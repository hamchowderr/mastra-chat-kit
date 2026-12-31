/**
 * # The knowledge map's data (beads mastra-chat-kit-m7r.3 and .12)
 *
 * Everything the map draws, read as one user. A small map is sent whole. A large one starts
 * with its totals, and its pages are asked for a topic or an agent at a time. Each user's map
 * stays in memory while they have it open (lib/knowledge-index.ts), so a change reads the
 * changed page only.
 *
 * With knowledge-index.ts and page-links.ts, the only files of the map that talk to Mastra
 * Knowledge, whose API is experimental. Checked against @mastra/core 1.91
 * (storage/domains/knowledge/pages.d.ts): `getPage`, `listNotes`, `listNotesMentioning` and
 * `listPageActivity` each filter by the read scope, so a hidden page never shows.
 */

import { type Knowledge, type KnowledgeNote, knowledgeScopeAddress } from '@mastra/core/knowledge';
import {
  createKnowledgeIndex,
  type IndexConfig,
  type KnowledgeIndex,
  type Reader,
} from './knowledge-index';
import { type MapConversation, type MapThread, mapConversations } from './map-conversations';
import type {
  KnowledgeMapUpdate,
  MapNote,
  MapPage,
  MapPageDetails,
  MapPageList,
  MapStart,
} from './map-types';
import type { PageOpen, ThreadOpen } from './page-opens';

export type KnowledgeMapConfig = {
  knowledge: Pick<Knowledge, 'readScopeFor' | 'getStorage' | 'onChange'>;
  /** The scope with the pages everyone shares. */
  orgScope: string;
  opens: IndexConfig['opens'] & {
    list: (pageId: string, limit: number) => Promise<PageOpen[]>;
    byThread: (resourceId: string) => Promise<ThreadOpen[]>;
  };
  /** A conversation, or undefined when this user has none with that id. */
  getThread: (threadId: string, resourceId: string) => Promise<MapThread | undefined>;
  /** The made-up pages' scope, and their opens by page path. */
  testData?: { scope: string; opens: { path: string; agentId: string; at: Date }[] };
  /** Tests set these lower. */
  linksPerQuery?: number;
  wholeMapBytes?: number;
};

/** How many notes, changes and opens a page's details list. */
const DETAILS_LIMIT = 50;
/** A page's details name this many of the pages that link to it. */
const LINKED_FROM_LIMIT = 200;
/** A map up to this size is sent whole. The first message stays under 200 KB either way. */
const WHOLE_MAP_BYTES = 150_000;
/** A page takes about 200 bytes or more, so a map with more pages is not worth measuring. */
const WHOLE_MAP_PAGES = 1_000;
/** With more changed pages than this, a large map starts afresh. */
const MANY_CHANGES = 200;
/** The most pages in one answer. */
export const MAX_LIST = 200;
/** How long a map stays in memory after its last use, and when it is read again from the start. */
const KEEP_MS = 60_000;
const OLD_MS = 10 * 60_000;

export type MapWatcher = {
  start: (start: MapStart) => void;
  update: (update: KnowledgeMapUpdate) => void;
  /** The map can't be read: nothing more comes. */
  failed: (error: unknown) => void;
};

/** Which pages of a large map: a topic's (empty for those without one), or an agent's. */
export type MapListQuery = { offset: number; limit: number } & (
  | { topicId: string }
  | { agentId: string }
);

type Held = {
  index: Promise<KnowledgeIndex>;
  since: number;
  users: number;
  timer?: ReturnType<typeof setTimeout>;
};

export function createKnowledgeMap(config: KnowledgeMapConfig) {
  const { knowledge, opens, testData } = config;

  async function open(resourceId: string): Promise<Reader> {
    const own = knowledgeScopeAddress('resource:$resourceId', { resourceId });
    const [storage, read] = await Promise.all([
      knowledge.getStorage(),
      // The user comes from the sign-in, never from the request.
      knowledge.readScopeFor([config.orgScope, own, ...(testData ? [testData.scope] : [])]),
    ]);
    const scopes = await storage.getScopesByAddress([own, ...(testData ? [testData.scope] : [])]);
    const scopeId = (address: string | undefined) => scopes.find((s) => s.address === address)?.id;
    const [ownId, testId] = [scopeId(own), scopeId(testData?.scope)];
    return { storage, read, ...(ownId ? { ownId } : {}), ...(testId ? { testId } : {}) };
  }

  /** Each user's map, while they use it. */
  const held = new Map<string, Held>();
  function letGo(resourceId: string, entry: Held) {
    if (held.get(resourceId) === entry) held.delete(resourceId);
    clearTimeout(entry.timer);
    entry.index.then((index) => index.end()).catch(() => undefined);
  }
  /** The user's map, up to date, and what to call when done with it. */
  async function take(resourceId: string): Promise<{ index: KnowledgeIndex; done: () => void }> {
    let entry = held.get(resourceId);
    if (entry && !entry.users && Date.now() - entry.since > OLD_MS) {
      letGo(resourceId, entry);
      entry = undefined;
    }
    if (!entry) {
      entry = {
        index: createKnowledgeIndex({
          open: () => open(resourceId),
          knowledge,
          opens,
          ...(testData ? { testOpens: testData.opens } : {}),
          ...(config.linksPerQuery ? { linksPerQuery: config.linksPerQuery } : {}),
        }),
        since: Date.now(),
        users: 0,
      };
      held.set(resourceId, entry);
    }
    const mine = entry;
    mine.users += 1;
    clearTimeout(mine.timer);
    const done = () => {
      mine.users -= 1;
      if (!mine.users) mine.timer = setTimeout(() => letGo(resourceId, mine), KEEP_MS);
    };
    try {
      const index = await mine.index;
      if (!index.ended()) {
        await index.fresh();
        return { index, done };
      }
    } catch (error) {
      done();
      letGo(resourceId, mine);
      throw error;
    }
    // It ended because a read failed: start again.
    done();
    letGo(resourceId, mine);
    return take(resourceId);
  }
  async function using<T>(resourceId: string, work: (index: KnowledgeIndex) => T | Promise<T>) {
    const { index, done } = await take(resourceId);
    try {
      return await work(index);
    } finally {
      done();
    }
  }

  async function conversationsOf(
    resourceId: string,
    pageIds: ReadonlySet<string>,
  ): Promise<MapConversation[]> {
    const [{ storage, read }, mine] = await Promise.all([
      open(resourceId),
      opens.byThread(resourceId),
    ]);
    return mapConversations({
      storage,
      read,
      opens: mine,
      pageIds,
      threadOf: (threadId) => config.getThread(threadId, resourceId),
    });
  }

  /** What the map starts with: all of it, or the totals of a large one. */
  function startOf(index: KnowledgeIndex, conversations: MapConversation[] | undefined): MapStart {
    const totals = index.totals();
    if (!conversations || index.views.size > WHOLE_MAP_PAGES) return { totals };
    const whole = { pages: [...index.views.values()], links: index.links(), conversations };
    const size = Buffer.byteLength(JSON.stringify(whole));
    return size > (config.wholeMapBytes ?? WHOLE_MAP_BYTES) ? { totals } : { totals, ...whole };
  }
  const maybeWhole = (index: KnowledgeIndex) => index.views.size <= WHOLE_MAP_PAGES;
  const talksOf = (resourceId: string, index: KnowledgeIndex) =>
    conversationsOf(resourceId, new Set(index.views.keys()));

  const map = (resourceId: string): Promise<MapStart> =>
    using(resourceId, async (index) =>
      startOf(index, maybeWhole(index) ? await talksOf(resourceId, index) : undefined),
    );

  /** The map, then what changes on it. Returns what stops it. */
  function watch(resourceId: string, { start, update, failed }: MapWatcher): () => void {
    let stopped = false;
    const stops: (() => void)[] = [];
    const stop = () => {
      stopped = true;
      for (const each of stops.splice(0)) each();
    };
    const fail = (error: unknown) => {
      if (stopped) return;
      stop();
      failed(error);
    };
    void (async () => {
      const { index, done } = await take(resourceId);
      if (stopped) return done();
      stops.push(done);

      let whole = false;
      let talks: string | undefined;
      /** Sends the map from the start. */
      const begin = async () => {
        for (;;) {
          const before = version;
          const conversations = maybeWhole(index) ? await talksOf(resourceId, index) : undefined;
          if (stopped) return;
          if (before !== version) continue;
          const first = startOf(index, conversations);
          whole = Boolean(first.pages);
          talks = JSON.stringify(first.conversations);
          // What came meanwhile is in it.
          next = { fresh: false, updates: [] };
          start(first);
          return;
        }
      };
      let version = 0;
      let working = false;
      let next: { fresh: boolean; updates: KnowledgeMapUpdate[] } = { fresh: true, updates: [] };
      const work = async () => {
        working = true;
        while (!stopped && (next.fresh || next.updates.length)) {
          const { fresh, updates } = next;
          next = { fresh: false, updates: [] };
          if (fresh) {
            await begin();
            continue;
          }
          // Reading or changing a page can change this user's conversations as well.
          const conversations = whole ? await talksOf(resourceId, index) : undefined;
          if (stopped) return;
          const now = JSON.stringify(conversations);
          const talked = now !== talks;
          talks = now;
          updates.forEach((change, i) => {
            const last = i === updates.length - 1;
            update({ ...change, ...(last && talked && conversations ? { conversations } : {}) });
          });
        }
        working = false;
      };
      const go = () => {
        if (!working) void work().catch(fail);
      };
      stops.push(
        index.watch({
          onError: fail,
          onChange: (change) => {
            version += 1;
            if (!change || (!whole && change.pages.length > MANY_CHANGES)) next.fresh = true;
            else next.updates.push(change);
            go();
          },
        }),
      );
      go();
    })().catch(fail);
    return stop;
  }

  /** Some pages of the map, the most read first. */
  const pages = (resourceId: string, query: MapListQuery): Promise<MapPageList> =>
    using(resourceId, async (index) => {
      const agentId = 'agentId' in query ? query.agentId : undefined;
      const topicId = 'topicId' in query ? query.topicId : undefined;
      const found = [...index.views.values()].filter((page) =>
        agentId === undefined ? (page.topicId ?? '') === topicId : Boolean(page.opens[agentId]),
      );
      const list = byReads(found, agentId).slice(query.offset, query.offset + query.limit);
      const ids = new Set(list.map((p) => p.id));
      return {
        pages: list,
        total: found.length,
        links: [...ids].flatMap((id) => index.linksFrom(id).filter((l) => ids.has(l.to))),
        conversations: await conversationsOf(resourceId, ids),
      };
    });

  /** One page with its text, notes, links, changes and opens; undefined when it can't be read. */
  const details = (pageId: string, resourceId: string): Promise<MapPageDetails | undefined> =>
    using(resourceId, async (index) => {
      const { storage, read } = await open(resourceId);
      const view = index.views.get(pageId);
      const page = view && (await storage.getPage({ id: pageId, read }));
      if (!page) return undefined;

      const limit = DETAILS_LIMIT;
      const [notes, mentions, activity, saved] = await Promise.all([
        storage.listNotes({ pageId, read, limit }),
        storage.listNotesMentioning({ pageId, read, limit }),
        storage.listPageActivity({ pageId, read, limit }),
        opens.list(pageId, limit),
      ]);
      const samples = view.test ? (testData?.opens ?? []).filter((o) => o.path === view.path) : [];

      // A conversation is linked only when it is this user's.
      const threads = new Map<string, Promise<MapThread | undefined>>();
      const threadOf = async (threadId: string | undefined) => {
        if (!threadId) return {};
        if (!threads.has(threadId)) threads.set(threadId, config.getThread(threadId, resourceId));
        const thread = await threads.get(threadId);
        return thread ? { thread } : {};
      };
      const noteView = async (n: KnowledgeNote): Promise<MapNote> => ({
        id: n.id,
        text: n.text,
        by: n.provenance.author,
        at: (n.when ?? n.createdAt).getTime(),
        ...(await threadOf(n.provenance.sourceThreadId)),
      });
      const known = (ids: Iterable<string>) =>
        [...new Set(ids)].flatMap((id) => index.views.get(id) ?? []);
      const linksTo = known(index.linksFrom(pageId).map((l) => l.to));
      const from = known(index.links().flatMap((l) => (l.to === pageId ? l.from : [])));
      const linkedFrom = byReads(from).slice(0, LINKED_FROM_LIMIT);
      const mentioning = known(mentions.notes.map((n) => n.pageId));

      return {
        page: { ...view, body: page.body ?? '', version: page.version },
        notes: await Promise.all(notes.notes.map(noteView)),
        mentions: await Promise.all(
          mentions.notes.map(async (n) => ({ ...(await noteView(n)), pageId: n.pageId })),
        ),
        linksTo: linksTo.map((p) => p.id),
        linkedFrom: linkedFrom.map((p) => p.id),
        linkedFromTotal: from.length,
        related: [...new Set([...linksTo, ...linkedFrom, ...mentioning])],
        changes: await Promise.all(
          activity.events.map(async (e) => ({
            id: e.id,
            action: e.action,
            by: e.provenance.author,
            at: e.createdAt.getTime(),
            ...(await threadOf(e.provenance.sourceThreadId)),
          })),
        ),
        opens: await Promise.all(
          [
            ...saved.map((o) => ({ agentId: o.agentId, at: o.at, threadId: o.threadId })),
            ...samples.map((o) => ({
              agentId: o.agentId,
              at: o.at.getTime(),
              threadId: undefined,
            })),
          ]
            .sort((a, b) => b.at - a.at)
            .slice(0, limit)
            .map(async (o) => ({
              agentId: o.agentId,
              at: o.at,
              ...(await threadOf(o.threadId)),
            })),
        ),
      };
    });

  return { map, pages, details, watch };
}

export type KnowledgeMapSource = ReturnType<typeof createKnowledgeMap>;

/** The most read first, by one agent or by all; then by name. */
function byReads(pages: MapPage[], agentId?: string): MapPage[] {
  const reads = (page: MapPage) =>
    agentId === undefined
      ? Object.values(page.opens).reduce((sum, { count }) => sum + count, 0)
      : (page.opens[agentId]?.count ?? 0);
  const counted = pages.map((page) => ({ page, reads: reads(page) }));
  counted.sort((a, b) => b.reads - a.reads || a.page.name.localeCompare(b.page.name));
  return counted.map(({ page }) => page);
}
