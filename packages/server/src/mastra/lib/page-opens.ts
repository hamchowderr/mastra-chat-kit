import type { AgentController, Session } from '@mastra/core/agent-controller';
import type { Knowledge } from '@mastra/core/knowledge';
import type { Database } from './database';
import { MODE_PREFIX } from './specialist-modes';

// Which agent opened which Knowledge page, when, and in which conversation (bead
// mastra-chat-kit-m7r.2). Mastra stores changes to pages, not reads, and the knowledge map
// draws its rings and mark sizes from reads.
//
// An open is a `knowledge_read` that returned a page. A search is not one, and several
// reads of a page in one run are one open. It is read off the Session's events, after the
// tool has answered, so saving can neither delay nor fail the agent's read.
//
// Checked against @mastra/core 1.91: AgentControllerEvent `tool_end` / `subagent_tool_end`
// (agent-controller/types.d.ts), knowledge_read's result (reference-knowledge-knowledge-tools.md),
// Knowledge.onChange (knowledge/changes.d.ts).

const READ_TOOL = 'knowledge_read';

export type PageOpen = {
  pageId: string;
  /** The kit agent: `chat`, or a specialist's id (`research`, `code`, …). */
  agentId: string;
  /** Whose conversation it was. */
  resourceId: string;
  threadId: string;
  /** Epoch ms. */
  at: number;
};

/** One agent's opens of one page. `last` is epoch ms. */
export type OpenSummary = { pageId: string; agentId: string; last: number; count: number };

/** One agent's opens of one page in one conversation. `last` is epoch ms. */
export type ThreadOpen = { threadId: string; pageId: string; agentId: string; last: number };

/** How long single opens are kept, for a page's history. The counts are kept for good. */
const HISTORY_MS = 90 * 24 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/**
 * The saved opens, in two tables of the kit's own, made on first use: one row per agent and
 * page with the count and the last time, and each single open of the last 90 days.
 *
 * The writes are single statements, in an order that a stop halfway cannot spoil.
 */
export function createPageOpens(database: Database) {
  const table = database.table('chat_kit_page_opens');
  const totals = database.table('chat_kit_page_reads');
  const listeners = new Set<(pageIds: string[]) => void>();
  const changed = (...pageIds: string[]) => {
    for (const listener of listeners) listener(pageIds);
  };
  /** Adds rows to the totals: a pair already there gets the counts together, and the later time. */
  const add = (rows: string) => `INSERT INTO ${totals} AS t (page_id, agent_id, opens, last_at)
    ${rows} ON CONFLICT (page_id, agent_id) DO UPDATE SET
      opens = t.opens + excluded.opens,
      last_at = CASE WHEN excluded.last_at > t.last_at THEN excluded.last_at ELSE t.last_at END`;

  let pruned = 0;
  const prune = async (now: number) => {
    if (now - pruned < DAY_MS) return;
    pruned = now;
    await database.run(`DELETE FROM ${table} WHERE opened_at < ?`, [now - HISTORY_MS]);
  };
  const create = async () => {
    await database.run(`CREATE TABLE IF NOT EXISTS ${table} (
      id ${database.counter},
      page_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      opened_at BIGINT NOT NULL
    )`);
    await database.run(
      `CREATE INDEX IF NOT EXISTS chat_kit_page_opens_page ON ${table} (page_id, opened_at)`,
    );
    await database.run(`CREATE TABLE IF NOT EXISTS ${totals} (
      page_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      opens BIGINT NOT NULL,
      last_at BIGINT NOT NULL,
      PRIMARY KEY (page_id, agent_id)
    )`);
    // Opens from before the totals are counted in once, before the old ones are deleted.
    await database.run(`INSERT INTO ${totals} (page_id, agent_id, opens, last_at)
      SELECT page_id, agent_id, COUNT(*), MAX(opened_at) FROM ${table}
      WHERE NOT EXISTS (SELECT 1 FROM ${totals})
      GROUP BY page_id, agent_id ON CONFLICT DO NOTHING`);
    await prune(Date.now());
  };
  let ready: Promise<void> | undefined;
  const run: Database['run'] = async (sql, values) => {
    ready ??= create().catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    await ready;
    return database.run(sql, values);
  };
  return {
    async record(open: PageOpen): Promise<void> {
      await run(
        `INSERT INTO ${table} (page_id, agent_id, resource_id, thread_id, opened_at) VALUES (?, ?, ?, ?, ?)`,
        [open.pageId, open.agentId, open.resourceId, open.threadId, open.at],
      );
      await run(add('VALUES (?, ?, 1, ?)'), [open.pageId, open.agentId, open.at]);
      changed(open.pageId);
      await prune(Date.now());
    },
    /** The single opens of the last 90 days, or one page's, newest first. */
    async list(pageId?: string, limit = 1000): Promise<PageOpen[]> {
      const rows = await run(
        `SELECT * FROM ${table} ${pageId ? 'WHERE page_id = ?' : ''} ORDER BY opened_at DESC, id DESC LIMIT ?`,
        [...(pageId ? [pageId] : []), limit],
      );
      return rows.map((r) => ({
        pageId: String(r.page_id),
        agentId: String(r.agent_id),
        resourceId: String(r.resource_id),
        threadId: String(r.thread_id),
        at: Number(r.opened_at),
      }));
    },
    /** A page was deleted: its opens go too. */
    async removePage(pageId: string): Promise<void> {
      await run(`DELETE FROM ${table} WHERE page_id = ?`, [pageId]);
      await run(`DELETE FROM ${totals} WHERE page_id = ?`, [pageId]);
      changed(pageId);
    },
    /** A page was merged into another: its opens count for that one. */
    async mergePage(fromId: string, intoId: string): Promise<void> {
      await run(`UPDATE ${table} SET page_id = ? WHERE page_id = ?`, [intoId, fromId]);
      await run(
        add(`SELECT CAST(? AS TEXT), agent_id, opens, last_at FROM ${totals} WHERE page_id = ?`),
        [intoId, fromId],
      );
      await run(`DELETE FROM ${totals} WHERE page_id = ?`, [fromId]);
      changed(fromId, intoId);
    },
    /** Each page's last open and number of opens, per agent: every page's, or these pages'. */
    async summary(pageIds?: string[]): Promise<OpenSummary[]> {
      if (pageIds?.length === 0) return [];
      const rows = await run(
        `SELECT page_id, agent_id, opens, last_at FROM ${totals} ${pageIds ? `WHERE page_id IN (${pageIds.map(() => '?').join(', ')})` : ''}`,
        pageIds,
      );
      return rows.map((r) => ({
        pageId: String(r.page_id),
        agentId: String(r.agent_id),
        last: Number(r.last_at),
        count: Number(r.opens),
      }));
    },
    /** A user's opens by conversation, each page's last one per agent. */
    async byThread(resourceId: string): Promise<ThreadOpen[]> {
      const rows = await run(
        `SELECT thread_id, page_id, agent_id, MAX(opened_at) AS last FROM ${table} WHERE resource_id = ? GROUP BY thread_id, page_id, agent_id`,
        [resourceId],
      );
      return rows.map((r) => ({
        threadId: String(r.thread_id),
        pageId: String(r.page_id),
        agentId: String(r.agent_id),
        last: Number(r.last),
      }));
    },
    /** Called with the pages whose saved opens changed. Returns an unsubscribe. */
    onChange(listener: (pageIds: string[]) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type PageOpens = ReturnType<typeof createPageOpens>;

/** The page a knowledge_read returned: none for a scope's own page or a list of scopes. */
export function openedPageId(result: unknown): string | undefined {
  let value = result;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  const page = (value as { page?: { id?: unknown; address?: unknown } } | null | undefined)?.page;
  return typeof page?.id === 'string' && !page.address ? page.id : undefined;
}

type OnError = (error: unknown) => void;

/** Save an open for each page the controller's agents and their helpers read. */
export function trackPageOpens(
  controller: AgentController,
  opens: Pick<PageOpens, 'record'>,
  onError: OnError = () => undefined,
): () => void {
  const followed = new Map<string, { session: Session; stop: () => void }>();
  const stopCreated = controller.onSessionCreated((session) => {
    const sessionId = session.identity.getId();
    /** Tool calls not ended yet, by id. `tool_end` doesn't name its tool. */
    const calls = new Map<string, string>();
    /** What this run has opened: agent or helper call, and page. */
    const seen = new Set<string>();

    const open = (reader: string, agentId: string, result: unknown) => {
      const pageId = openedPageId(result);
      const threadId = session.thread.getId();
      if (!pageId || !threadId || seen.has(`${reader} ${pageId}`)) return;
      seen.add(`${reader} ${pageId}`);
      opens
        .record({
          pageId,
          agentId,
          resourceId: session.identity.getResourceId(),
          threadId,
          at: Date.now(),
        })
        .catch(onError);
    };

    followed.get(sessionId)?.stop();
    const stop = session.subscribe((event) => {
      switch (event.type) {
        case 'agent_start':
          calls.clear();
          seen.clear();
          return;
        case 'tool_start':
        case 'tool_approval_required':
          calls.set(event.toolCallId, event.toolName);
          return;
        case 'tool_end': {
          const tool = calls.get(event.toolCallId);
          calls.delete(event.toolCallId);
          if (tool !== READ_TOOL || event.isError || event.denied) return;
          const mode = session.mode.get();
          const agentId = mode.startsWith(MODE_PREFIX) ? mode.slice(MODE_PREFIX.length) : 'chat';
          return open('', agentId, event.result);
        }
        case 'subagent_tool_end':
          if (event.subToolName !== READ_TOOL || event.isError) return;
          return open(event.toolCallId, event.agentType, event.subToolResult);
        default:
          return;
      }
    });
    followed.set(sessionId, { session, stop });
  });
  const stopDeleted = controller.onSessionDeleted((session) => {
    const id = session.identity.getId();
    const entry = followed.get(id);
    if (entry?.session !== session) return;
    entry.stop();
    followed.delete(id);
  });
  return () => {
    stopCreated();
    stopDeleted();
    for (const { stop } of followed.values()) stop();
    followed.clear();
  };
}

/** Keep the opens in step with the pages: a deleted page's go, a merged page's move over. */
export function followPageChanges(
  knowledge: Knowledge,
  opens: Pick<PageOpens, 'removePage' | 'mergePage'>,
  onError: OnError = () => undefined,
): () => void {
  return knowledge.onChange((event) => {
    if (event.kind !== 'page') return;
    if (event.op === 'delete') opens.removePage(event.pageId).catch(onError);
    if (event.op === 'merge' && event.sourceId) {
      opens.mergePage(event.sourceId, event.pageId).catch(onError);
    }
  });
}
