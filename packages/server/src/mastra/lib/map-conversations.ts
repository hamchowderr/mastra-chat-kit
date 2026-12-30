import type { KnowledgeReadScope, KnowledgeStorage } from '@mastra/core/knowledge';
import type { ThreadOpen } from './page-opens';

/**
 * The conversations on the knowledge map (bead mastra-chat-kit-m7r.8): the signed-in user's
 * own, with the pages an agent opened or changed in each.
 *
 * Checked against @mastra/core 1.91 (storage/domains/knowledge/pages.d.ts):
 * `listPageActivity` without a page lists the changes to every page in the read scope,
 * newest first, each with the conversation it was made in.
 */

/** A conversation of the signed-in user's. */
export type MapThread = { id: string; title: string };

/** One page in a conversation, by one agent. Epoch ms. */
export type MapTouch = { pageId: string; agentId: string; opened?: number; changed?: number };

/** `pages` has the newest touch first. */
export type MapConversation = MapThread & { pages: MapTouch[] };

/** The map shows this many conversations, the newest. */
export const MAX_CONVERSATIONS = 50;
/** Mastra's most for one listPageActivity call, and how many calls to look back. */
const PAGE_SIZE = 100;
const MAX_CALLS = 5;

const AGENT = 'agent:';
const lastOf = ({ opened = 0, changed = 0 }: MapTouch) => Math.max(opened, changed);

export async function mapConversations({
  storage,
  read,
  opens,
  pageIds,
  threadOf,
}: {
  storage: Pick<KnowledgeStorage, 'listPageActivity'>;
  read: KnowledgeReadScope;
  /** This user's opens. */
  opens: ThreadOpen[];
  /** The pages on the map: a page that is gone, or can't be read, is left out. */
  pageIds: ReadonlySet<string>;
  /** Undefined when the conversation is not this user's. */
  threadOf: (threadId: string) => Promise<MapThread | undefined>;
}): Promise<MapConversation[]> {
  const threads = new Map<string, Map<string, MapTouch>>();
  const touch = (threadId: string, pageId: string, agentId: string, over: Partial<MapTouch>) => {
    if (!pageIds.has(pageId)) return;
    const pages = threads.get(threadId) ?? new Map<string, MapTouch>();
    threads.set(threadId, pages);
    const key = `${agentId} ${pageId}`;
    pages.set(key, { pageId, agentId, ...pages.get(key), ...over });
  };

  for (const { threadId, pageId, agentId, last } of opens) {
    touch(threadId, pageId, agentId, { opened: last });
  }
  let cursor: string | undefined;
  const seen = new Set<string>();
  for (let call = 0; call < MAX_CALLS; call++) {
    const { events, nextCursor } = await storage.listPageActivity({
      read,
      limit: PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    });
    for (const { pageId, provenance, createdAt } of events) {
      const { author, sourceThreadId } = provenance;
      const key = `${sourceThreadId} ${author} ${pageId}`;
      // Newest first: a later one is an older change.
      if (!sourceThreadId || !author.startsWith(AGENT) || seen.has(key)) continue;
      seen.add(key);
      touch(sourceThreadId, pageId, author.slice(AGENT.length), { changed: createdAt.getTime() });
    }
    cursor = nextCursor;
    if (!cursor) break;
  }

  const newest = [...threads]
    .map(([id, pages]) => ({
      id,
      pages: [...pages.values()].sort((a, b) => lastOf(b) - lastOf(a)),
    }))
    .sort((a, b) => lastOf(b.pages[0] as MapTouch) - lastOf(a.pages[0] as MapTouch));

  // Changes come from everyone's conversations, so look past the ones that aren't this user's.
  const mine: MapConversation[] = [];
  for (let i = 0; i < newest.length && mine.length < MAX_CONVERSATIONS; i += MAX_CONVERSATIONS) {
    const found = await Promise.all(
      newest.slice(i, i + MAX_CONVERSATIONS).map(async ({ id, pages }) => {
        const thread = await threadOf(id);
        return thread ? [{ ...thread, pages }] : [];
      }),
    );
    mine.push(...found.flat());
  }
  return mine.slice(0, MAX_CONVERSATIONS);
}
