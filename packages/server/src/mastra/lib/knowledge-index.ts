/**
 * # One user's knowledge map in memory (bead mastra-chat-kit-m7r.12)
 *
 * Reads every page this user may read once, then only what changes: Mastra's change events
 * name the page, and that page alone is read again. Every read uses the user's own read
 * scope, so Mastra decides what they see, now and after each change.
 *
 * Checked against @mastra/core 1.91: `getPages`, `listPages`, `countNotes` and `listPageLinks`
 * filter by the read scope (storage/domains/knowledge/pages.d.ts); change events carry ids
 * only, and creating a scope tells nothing of its pages (knowledge/changes.d.ts).
 */

import type {
  Knowledge,
  KnowledgeChangeEvent,
  KnowledgePage,
  KnowledgeReadScope,
  KnowledgeStorage,
} from '@mastra/core/knowledge';
import { totalsOf, totalsUpdate } from './map-totals';
import type { KnowledgeMapUpdate, MapLink, MapOpens, MapPage, MapTotals } from './map-types';
import { chunks, IDS_PER_QUERY, type LinkReader, linksIn, linksOut } from './page-links';
import type { OpenSummary } from './page-opens';

/** Mastra's most for one listPages call. */
const PAGE_SIZE = 100;
/** Changes this close together become one update: writing a page emits several. */
const SETTLE_MS = 100;

/** Who reads, and what they may. */
export type Reader = {
  storage: KnowledgeStorage;
  read: KnowledgeReadScope;
  /** The scope of their own pages, and of the made-up ones, once there are any. */
  ownId?: string;
  testId?: string;
};

export type IndexConfig = {
  /** Called again when a scope was made: it can be one this user reads. */
  open: () => Promise<Reader>;
  knowledge: Pick<Knowledge, 'onChange'>;
  opens: {
    summary: (pageIds?: string[]) => Promise<OpenSummary[]>;
    onChange: (listener: (pageIds: string[]) => void) => () => void;
  };
  /** The made-up pages' opens, by page path. */
  testOpens?: { path: string; agentId: string; at: Date }[];
  linksPerQuery?: number;
};

export type IndexChange = Pick<KnowledgeMapUpdate, 'pages' | 'removed' | 'links' | 'totals'>;
export type IndexWatcher = {
  /** Undefined when the index was read again from the start. */
  onChange: (change: IndexChange | undefined) => void;
  /** The index could not be kept up to date, and has ended. */
  onError: (error: unknown) => void;
};

/** What the map keeps of a page: never its text. */
type Kept = Pick<KnowledgePage, 'id' | 'name' | 'description' | 'key' | 'parentId' | 'scopeId'> & {
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
};
const keep = (p: KnowledgePage): Kept => ({
  id: p.id,
  name: p.name,
  description: p.description,
  key: p.key,
  parentId: p.parentId,
  scopeId: p.scopeId,
  createdAt: p.createdAt.getTime(),
  updatedAt: p.updatedAt.getTime(),
  updatedBy: p.updatedBy.author,
});

/** What is known to have changed, and not read again yet. */
type Dirty = {
  pages: Set<string>;
  notes: Set<string>;
  opens: Set<string>;
  /** A page moved between scopes: pages under it may be new to this user. */
  all: boolean;
  scopes: boolean;
};
const clean = (): Dirty => ({
  pages: new Set(),
  notes: new Set(),
  opens: new Set(),
  all: false,
  scopes: false,
});

export async function createKnowledgeIndex(config: IndexConfig) {
  const kept = new Map<string, Kept>();
  const children = new Map<string, Set<string>>();
  const notes = new Map<string, number>();
  /** Out of each page. */
  const links = new Map<string, MapLink[]>();
  const opens = new Map<string, Record<string, MapOpens>>();
  const views = new Map<string, MapPage>();
  let totals: MapTotals = { pages: 0, test: 0, topics: [], agents: [] };
  let reader: Reader;

  const watchers = new Set<IndexWatcher>();
  let dirty = clean();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let ended = false;

  const linkReader = (): LinkReader => ({
    storage: reader.storage,
    read: reader.read,
    readable: (id) => kept.has(id),
    ...(config.linksPerQuery ? { limit: config.linksPerQuery } : {}),
  });

  function put(page: Kept) {
    drop(page.id);
    kept.set(page.id, page);
    if (!page.parentId) return;
    const siblings = children.get(page.parentId) ?? new Set();
    children.set(page.parentId, siblings.add(page.id));
  }
  function drop(id: string) {
    const parentId = kept.get(id)?.parentId;
    if (parentId) {
      children.get(parentId)?.delete(id);
      if (!children.get(parentId)?.size) children.delete(parentId);
    }
    kept.delete(id);
  }
  /** These pages and every one under them. */
  function withDescendants(ids: Iterable<string>): Set<string> {
    const all = new Set(ids);
    // A Set goes on to what is added to it on the way.
    for (const id of all) for (const child of children.get(id) ?? []) all.add(child);
    return all;
  }
  function putLinks(all: MapLink[]) {
    for (const link of all) {
      const from = links.get(link.from);
      if (from) from.push(link);
      else links.set(link.from, [link]);
    }
  }

  async function readNotes(ids: string[]) {
    const { storage, read } = reader;
    const counts = await Promise.all(
      chunks(ids, IDS_PER_QUERY).map((pageIds) => storage.countNotes({ pageIds, read })),
    );
    for (const count of counts) for (const [id, n] of Object.entries(count)) notes.set(id, n);
  }
  async function readOpens(ids?: string[]) {
    const summary = await config.opens.summary(ids);
    for (const id of ids ?? [...opens.keys()]) opens.delete(id);
    for (const { pageId, agentId, last, count } of summary) {
      if (!kept.has(pageId)) continue;
      opens.set(pageId, { ...opens.get(pageId), [agentId]: { last, count } });
    }
  }

  function viewOf(page: Kept): MapPage {
    // From the top page down to this one.
    const chain = [page];
    for (;;) {
      const parent = kept.get(chain[0]?.parentId ?? '');
      if (!parent) break;
      chain.unshift(parent);
    }
    const top = chain[0] ?? page;
    const keys = chain.map((p) => p.key);
    const path = keys.every(Boolean) ? keys.join('/') : undefined;
    const test = Boolean(reader.testId && page.scopeId === reader.testId);
    const read = { ...opens.get(page.id) };
    for (const sample of (test && config.testOpens) || []) {
      if (sample.path !== path) continue;
      const before = read[sample.agentId];
      read[sample.agentId] = {
        last: Math.max(before?.last ?? 0, sample.at.getTime()),
        count: (before?.count ?? 0) + 1,
      };
    }
    return {
      id: page.id,
      name: page.name,
      ...(page.description ? { description: page.description } : {}),
      ...(path ? { path } : {}),
      // A top page with pages under it is a topic; one with none has no topic yet.
      ...(children.has(top.id) ? { topicId: top.id } : {}),
      createdAt: page.createdAt,
      updatedAt: page.updatedAt,
      updatedBy: page.updatedBy,
      notes: notes.get(page.id) ?? 0,
      opens: read,
      ...(reader.ownId && page.scopeId === reader.ownId ? { own: true as const } : {}),
      ...(test ? { test: true as const } : {}),
    };
  }

  async function readAll() {
    reader = await config.open();
    for (const part of [kept, children, notes, links, opens, views]) part.clear();
    let cursor: string | undefined;
    do {
      const list = await reader.storage.listPages({
        read: reader.read,
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      });
      for (const page of list.pages) put(keep(page));
      cursor = list.nextCursor;
    } while (cursor);
    const ids = [...kept.keys()];
    const [all] = await Promise.all([linksOut(linkReader(), ids), readNotes(ids), readOpens()]);
    putLinks(all);
    for (const page of kept.values()) views.set(page.id, viewOf(page));
    totals = totalsOf(views);
  }

  /** Reads the changed pages again. Undefined when nothing this user sees is different. */
  async function readChanged(changes: Dirty): Promise<IndexChange | undefined> {
    const { storage, read } = reader;
    const known = (ids: Set<string>) => [...ids].filter((id) => kept.has(id));
    const pageIds = [...changes.pages];
    const noted = [...changes.notes].filter((id) => !changes.pages.has(id));

    const found = (
      await Promise.all(
        chunks([...pageIds, ...noted], IDS_PER_QUERY).map((ids) => storage.getPages({ ids, read })),
      )
    )
      .flat()
      .filter((page) => !page.isScope);
    // Whose place on the map can be different: the pages, those under them, and the pages
    // they were and are under, which can become a topic or stop being one.
    const parents = (ids: string[]) => ids.flatMap((id) => kept.get(id)?.parentId ?? []);
    const placed = new Set([...withDescendants(pageIds), ...noted, ...parents(pageIds)]);
    const readable = new Set(found.map((p) => p.id));
    for (const id of [...pageIds, ...noted]) if (!readable.has(id)) drop(id);
    for (const page of found) put(keep(page));
    for (const id of [...withDescendants(pageIds), ...parents(pageIds)]) placed.add(id);
    // A page this user can't read, before or now.
    const now = [...readable];
    const gone = [...placed].filter((id) => !kept.has(id) && views.has(id));

    const relink = new Map<string, MapLink[]>();
    if (now.length || gone.length) {
      const changedPages = pageIds.filter((id) => kept.has(id));
      const [out, into] = await Promise.all([
        linksOut(linkReader(), now),
        linksIn(linkReader(), changedPages),
        readNotes(now),
        readOpens(known(new Set([...now, ...changes.opens]))),
      ]);
      const all = into ? [...out, ...into] : await linksOut(linkReader(), [...kept.keys()]);
      const from = new Set(now);
      const to = new Set([...changedPages, ...gone]);
      for (const [id, own] of links) {
        const left = into && !from.has(id) ? own.filter((l) => !to.has(l.to)) : [];
        if (left.length === own.length) continue;
        relink.set(id, own);
        if (left.length) links.set(id, left);
        else links.delete(id);
      }
      for (const { from: id } of all) {
        if (!relink.has(id)) relink.set(id, [...(links.get(id) ?? [])]);
      }
      const have = new Set([...relink.keys()].flatMap((id) => (links.get(id) ?? []).map(linkKey)));
      putLinks(
        all.filter((link) => {
          const key = linkKey(link);
          return !have.has(key) && have.add(key);
        }),
      );
      for (const id of gone) {
        links.delete(id);
        notes.delete(id);
        opens.delete(id);
        views.delete(id);
      }
    } else {
      await readOpens(known(changes.opens));
    }

    for (const id of known(changes.opens)) placed.add(id);
    const pages: MapPage[] = [];
    for (const id of placed) {
      const page = kept.get(id);
      if (!page) continue;
      const view = viewOf(page);
      if (JSON.stringify(view) === JSON.stringify(views.get(id))) continue;
      views.set(id, view);
      pages.push(view);
    }
    const sorted = (own: MapLink[] = []) => own.map(linkKey).sort().join();
    const of = [...relink]
      .filter(([id, own]) => kept.has(id) && sorted(own) !== sorted(links.get(id)))
      .map(([id]) => id);
    if (!pages.length && !gone.length && !of.length) return undefined;

    const before = totals;
    if (pages.length || gone.length) totals = totalsOf(views);
    const counted = totalsUpdate(before, totals);
    return {
      pages,
      removed: gone,
      ...(of.length ? { links: { of, links: of.flatMap((id) => links.get(id) ?? []) } } : {}),
      ...(counted ? { totals: counted } : {}),
    };
  }

  async function catchUp(changes: Dirty) {
    let all = changes.all;
    if (changes.scopes && !all) {
      const { read, ownId, testId } = await config.open();
      const before = [reader.read, reader.ownId, reader.testId];
      all = JSON.stringify([read, ownId, testId]) !== JSON.stringify(before);
    }
    const change = all ? await readAll() : await readChanged(changes);
    if (all || change) for (const { onChange } of watchers) onChange(change ?? undefined);
  }

  function end(error?: unknown) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    for (const stop of stops) stop();
    for (const { onError } of watchers) if (error !== undefined) onError(error);
    watchers.clear();
  }

  /** One read at a time, in turn. A failed one ends the index: it would show an old map. */
  function run(changes: Dirty): Promise<unknown> {
    const next = last.then(() => (ended ? undefined : catchUp(changes)));
    last = next.catch(end);
    return next;
  }

  const settle = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      const changes = dirty;
      dirty = clean();
      void run(changes).catch(() => undefined);
    }, SETTLE_MS);
  };
  const onKnowledge = (event: KnowledgeChangeEvent) => {
    if (event.kind === 'scope') dirty.scopes = true;
    else if (event.kind === 'note' || event.kind === 'item') dirty.notes.add(event.pageId);
    else if (event.kind === 'page') {
      const ids = [event.pageId, ...(event.sourceId ? [event.sourceId] : [])];
      const moved = event.op !== 'create' && event.op !== 'update';
      for (const id of moved ? withDescendants(ids) : ids) dirty.pages.add(id);
      if (event.fromScopeId && event.fromScopeId !== event.scopeId) dirty.all = true;
    } else return;
    settle();
  };
  // Listening before the first read, so nothing between the two is missed.
  const stops = [
    config.knowledge.onChange(onKnowledge),
    config.opens.onChange((pageIds) => {
      for (const id of pageIds) dirty.opens.add(id);
      settle();
    }),
  ];
  const first = readAll();
  last = first.catch(end);
  await first;

  return {
    views: views as ReadonlyMap<string, MapPage>,
    linksFrom: (id: string): readonly MapLink[] => links.get(id) ?? [],
    links: () => [...links.values()].flat(),
    totals: () => totals,
    ended: () => ended,
    end: () => end(),
    /**
     * Resolves once everything changed so far has been read. The changes stay marked: Mastra
     * finishes a page's links a moment after it tells of the page.
     */
    async fresh(): Promise<void> {
      const changed = dirty.pages.size + dirty.notes.size + dirty.opens.size;
      await (changed || dirty.all || dirty.scopes ? run({ ...dirty }) : last);
    },
    watch(watcher: IndexWatcher): () => void {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
  };
}

const linkKey = ({ from, to, kind }: MapLink) => `${from} ${to} ${kind}`;

export type KnowledgeIndex = Awaited<ReturnType<typeof createKnowledgeIndex>>;
