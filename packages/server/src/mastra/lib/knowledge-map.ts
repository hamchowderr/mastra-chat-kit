/**
 * # The knowledge map's data (bead mastra-chat-kit-m7r.3)
 *
 * Everything the map draws, read as one user: the pages they may read with their topic,
 * author, last change and opens per agent, the links between them, and one page's details.
 * The only file of the map that talks to Mastra Knowledge, whose API is experimental.
 *
 * Checked against @mastra/core 1.91 (storage/domains/knowledge/pages.d.ts): `listPages`,
 * `listPageLinks`, `countNotes`, `listNotes`, `listNotesMentioning` and `listPageActivity`
 * each filter by the read scope, so a hidden page never shows, not even as a count.
 */

import {
  type Knowledge,
  type KnowledgeNote,
  type KnowledgePage,
  knowledgeScopeAddress,
} from '@mastra/core/knowledge';
import { type MapConversation, type MapThread, mapConversations } from './map-conversations';
import type { OpenSummary, PageOpen, ThreadOpen } from './page-opens';

/** One agent's opens of a page. `last` is epoch ms. */
export type MapOpens = { last: number; count: number };

export type MapPage = {
  id: string;
  name: string;
  description?: string;
  /** The page's address inside its scope (`guides/memory`), when every step has a key. */
  path?: string;
  /** The top page this one belongs under; a topic is its own. Missing: no topic yet. */
  topicId?: string;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  /** Who made the last change: `agent:<id>`, `user:<id>`, `sync:<source>` or `host`. */
  updatedBy: string;
  notes: number;
  /** By agent id. */
  opens: Record<string, MapOpens>;
  /** The signed-in user's own page, not a shared one. */
  own?: true;
  /** Made up (KNOWLEDGE_TEST_DATA). */
  test?: true;
};

/** A link in a page's text, or in a note on it. */
export type MapLink = { from: string; to: string; kind: 'body' | 'note' };

export type KnowledgeMap = {
  pages: MapPage[];
  links: MapLink[];
  /** The signed-in user's own, newest first. */
  conversations: MapConversation[];
};

export type MapNote = {
  id: string;
  text: string;
  by: string;
  at: number;
  thread?: MapThread;
};

export type MapPageDetails = {
  page: MapPage & { body: string; version: number };
  notes: MapNote[];
  /** Notes on other pages that mention this one. */
  mentions: (MapNote & { pageId: string })[];
  linksTo: string[];
  linkedFrom: string[];
  /** Newest first. */
  changes: { id: string; action: string; by: string; at: number; thread?: MapThread }[];
  /** Newest first. */
  opens: { agentId: string; at: number; thread?: MapThread }[];
};

export type KnowledgeMapConfig = {
  knowledge: Pick<Knowledge, 'readScopeFor' | 'getStorage' | 'onChange'>;
  /** The scope with the pages everyone shares. */
  orgScope: string;
  opens: {
    summary: () => Promise<OpenSummary[]>;
    list: (pageId: string) => Promise<PageOpen[]>;
    byThread: (resourceId: string) => Promise<ThreadOpen[]>;
    onChange: (listener: () => void) => () => void;
  };
  /** A conversation, or undefined when this user has none with that id. */
  getThread: (threadId: string, resourceId: string) => Promise<MapThread | undefined>;
  /** The made-up pages' scope, and their opens by page path. */
  testData?: { scope: string; opens: { path: string; agentId: string; at: Date }[] };
};

/** Mastra's most for one listPages, listNotes or listPageActivity call. */
const PAGE_SIZE = 100;
/** How many page ids go into one links or notes query. */
const IDS_PER_QUERY = 500;
const MAX_LINKS_PER_QUERY = 10_000;
/** How many notes, changes and opens a page's details list. */
const DETAILS_LIMIT = 50;

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

export function createKnowledgeMap(config: KnowledgeMapConfig) {
  const { knowledge, opens, testData } = config;

  async function open(resourceId: string) {
    const own = knowledgeScopeAddress('resource:$resourceId', { resourceId });
    const [storage, read] = await Promise.all([
      knowledge.getStorage(),
      // The user comes from the sign-in, never from the request.
      knowledge.readScopeFor([config.orgScope, own, ...(testData ? [testData.scope] : [])]),
    ]);
    const scopes = await storage.getScopesByAddress([own, ...(testData ? [testData.scope] : [])]);
    const scopeId = (address: string | undefined) => scopes.find((s) => s.address === address)?.id;
    return { storage, read, ownId: scopeId(own), testId: scopeId(testData?.scope) };
  }

  /** The whole map as one user sees it. */
  async function map(resourceId: string): Promise<KnowledgeMap> {
    const { storage, read, ownId, testId } = await open(resourceId);

    const found = new Map<string, KnowledgePage>();
    let cursor: string | undefined;
    do {
      const list = await storage.listPages({
        read,
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      });
      for (const page of list.pages) found.set(page.id, page);
      cursor = list.nextCursor;
    } while (cursor);

    const ids = [...found.keys()];
    const groups = chunks(ids, IDS_PER_QUERY);
    const [edges, noteCounts, summary, conversations] = await Promise.all([
      Promise.all(
        groups.map((pageIds) =>
          storage.listPageLinks({ pageIds, read, direction: 'out', limit: MAX_LINKS_PER_QUERY }),
        ),
      ),
      Promise.all(groups.map((pageIds) => storage.countNotes({ pageIds, read }))),
      opens.summary(),
      opens.byThread(resourceId).then((mine) =>
        mapConversations({
          storage,
          read,
          opens: mine,
          pageIds: new Set(ids),
          threadOf: (threadId) => config.getThread(threadId, resourceId),
        }),
      ),
    ]);
    const notes: Record<string, number> = Object.assign({}, ...noteCounts);
    const parents = new Set([...found.values()].map((p) => p.parentId));

    /** From the top page down to this one. */
    const chainOf = (page: KnowledgePage): KnowledgePage[] => {
      const parent = page.parentId ? found.get(page.parentId) : undefined;
      return parent ? [...chainOf(parent), page] : [page];
    };

    const pages = new Map<string, MapPage>();
    const testPaths = new Map<string, MapPage>();
    for (const page of found.values()) {
      const chain = chainOf(page);
      const top = chain[0] ?? page;
      const keys = chain.map((p) => p.key);
      const view: MapPage = {
        id: page.id,
        name: page.name,
        ...(page.description ? { description: page.description } : {}),
        ...(keys.every(Boolean) ? { path: keys.join('/') } : {}),
        // A top page with pages under it is a topic; one with none has no topic yet.
        ...(parents.has(top.id) ? { topicId: top.id } : {}),
        createdAt: page.createdAt.getTime(),
        updatedAt: page.updatedAt.getTime(),
        updatedBy: page.updatedBy.author,
        notes: notes[page.id] ?? 0,
        opens: {},
        ...(ownId && page.scopeId === ownId ? { own: true as const } : {}),
        ...(testId && page.scopeId === testId ? { test: true as const } : {}),
      };
      pages.set(page.id, view);
      if (view.test && view.path) testPaths.set(view.path, view);
    }

    for (const { pageId, agentId, last, count } of summary) {
      const page = pages.get(pageId);
      if (page) page.opens[agentId] = { last, count };
    }
    for (const sample of testData?.opens ?? []) {
      const page = testPaths.get(sample.path);
      if (!page) continue;
      const before = page.opens[sample.agentId];
      page.opens[sample.agentId] = {
        last: Math.max(before?.last ?? 0, sample.at.getTime()),
        count: (before?.count ?? 0) + 1,
      };
    }

    return {
      pages: [...pages.values()],
      links: edges.flat().map((e) => ({ from: e.fromPageId, to: e.toPageId, kind: e.kind })),
      conversations,
    };
  }

  /** One page with its text, notes, links, changes and opens; undefined when it can't be read. */
  async function details(pageId: string, resourceId: string): Promise<MapPageDetails | undefined> {
    const [{ storage, read }, whole] = await Promise.all([open(resourceId), map(resourceId)]);
    const view = whole.pages.find((p) => p.id === pageId);
    const page = view && (await storage.getPage({ id: pageId, read }));
    if (!page) return undefined;

    const limit = DETAILS_LIMIT;
    const [notes, mentions, activity, saved] = await Promise.all([
      storage.listNotes({ pageId, read, limit }),
      storage.listNotesMentioning({ pageId, read, limit }),
      storage.listPageActivity({ pageId, read, limit }),
      opens.list(pageId),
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
    const other = (from: 'from' | 'to', to: 'from' | 'to') => [
      ...new Set(whole.links.filter((l) => l[from] === pageId).map((l) => l[to])),
    ];

    return {
      page: { ...view, body: page.body ?? '', version: page.version },
      notes: await Promise.all(notes.notes.map(noteView)),
      mentions: await Promise.all(
        mentions.notes.map(async (n) => ({ ...(await noteView(n)), pageId: n.pageId })),
      ),
      linksTo: other('from', 'to'),
      linkedFrom: other('to', 'from'),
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
          ...samples.map((o) => ({ agentId: o.agentId, at: o.at.getTime(), threadId: undefined })),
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
  }

  /** Called when a page, note or open changed anywhere: read the map again to see what. */
  function onChange(listener: () => void): () => void {
    const stops = [knowledge.onChange(() => listener()), opens.onChange(listener)];
    return () => {
      for (const stop of stops) stop();
    };
  }

  return { map, details, onChange };
}

export type KnowledgeMapSource = ReturnType<typeof createKnowledgeMap>;

/** What changed between two reads of the map, or undefined when nothing did. */
export type KnowledgeMapUpdate = {
  /** New and changed pages, whole. */
  pages: MapPage[];
  removed: string[];
  /** Every link, when any changed. */
  links?: MapLink[];
  /** Every conversation, when any changed. */
  conversations?: MapConversation[];
};

export function mapUpdate(
  before: KnowledgeMap,
  after: KnowledgeMap,
): KnowledgeMapUpdate | undefined {
  const was = new Map(before.pages.map((p) => [p.id, JSON.stringify(p)]));
  const pages = after.pages.filter((p) => was.get(p.id) !== JSON.stringify(p));
  const now = new Set(after.pages.map((p) => p.id));
  const removed = before.pages.filter((p) => !now.has(p.id)).map((p) => p.id);
  const differs = (part: 'links' | 'conversations') =>
    JSON.stringify(before[part]) !== JSON.stringify(after[part]);
  const relinked = differs('links');
  const talked = differs('conversations');
  if (!pages.length && !removed.length && !relinked && !talked) return undefined;
  return {
    pages,
    removed,
    ...(relinked ? { links: after.links } : {}),
    ...(talked ? { conversations: after.conversations } : {}),
  };
}
