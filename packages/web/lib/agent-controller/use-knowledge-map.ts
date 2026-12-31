'use client';

// The knowledge map's state (beads mastra-chat-kit-m7r.3, .12 and .14): the pages the signed-in user
// may read with their topic, links and opens, and the whole map counted, kept live from GET
// /agent-controller/knowledge/feed (server routes/knowledge-map.ts). UI-free: a view draws it.

import { useEffect, useMemo, useState } from 'react';
import { type PageView, queryOf, type Scope } from './knowledge-view';
import { openLiveFeed } from './live-feed';

/** One page, as the server sends it (server lib/map-types.ts). Times are epoch ms. */
export type MapPage = {
  id: string;
  name: string;
  description?: string;
  path?: string;
  /** The top page this one belongs under; a topic is its own. Missing: no topic yet. */
  topicId?: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  notes: number;
  /** By agent id. */
  opens: Record<string, { last: number; count: number }>;
  own?: true;
  test?: true;
};

export type MapLink = { from: string; to: string; kind: 'body' | 'note' };

/** One agent's reads: how often, and epoch ms of the last. */
export type MapReads = { count: number; last: number };

export type MapTopic = {
  /** The top page's id; empty for the pages without a topic. */
  id: string;
  name: string;
  createdAt: number;
  /** How many pages it has. */
  pages: number;
  /** How often they were read in all. */
  reads: number;
  /** The agents that read it most, by agent id. Missing where there are too many topics. */
  readers?: Record<string, MapReads>;
  /** Reads by groups of agents: those that read the same topic most, by that topic's id. */
  groups?: Record<string, number>;
  own?: true;
  test?: true;
};

/** What one agent has read. `pages` and `count` are over the whole map. */
export type MapReader = MapReads & { id: string; pages: number; topicId: string };

/** The whole map counted, however many pages there are. */
export type MapTotals = {
  pages: number;
  test: number;
  topics: MapTopic[];
  agents: MapReader[];
};

export type KnowledgeMap = {
  totals: MapTotals;
  /** Every page; on a large map, some of the scope `useKnowledgeMap` was asked for. */
  pages: MapPage[];
  links: MapLink[];
  /** A large map only: `pages` is not all of them. */
  large?: {
    /** What `pages` are of, and all of those counted. Missing until the first ones are here. */
    part?: { scope: Scope } & Omit<PageList, 'pages' | 'links'>;
    /** Pages that changed since the map was opened, the last one last. */
    recent: MapPage[];
  };
};

/** What the server starts with. A large map has only the totals. */
export type KnowledgeMapStart = { totals: MapTotals } & Partial<
  Pick<KnowledgeMap, 'pages' | 'links'>
>;

/** What changed: pages whole, and the topics and agents whose counts changed. */
export type KnowledgeMapUpdate = {
  pages: MapPage[];
  removed: string[];
  /** Every link that now goes out from the pages in `of`. */
  links?: { of: string[]; links: MapLink[] };
  totals?: MapTotals & { gone: { topics: string[]; agents: string[] } };
};

/** Some pages of a large map, most read first, as the server sends them. */
export type PageList = Pick<PageView, 'pages' | 'links' | 'total' | 'agents' | 'looks'> & {
  topics?: MapTopic[];
};

function merged<T extends { id: string }>(items: T[], changed: T[], gone: string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const id of gone) byId.delete(id);
  for (const item of changed) byId.set(item.id, item);
  return [...byId.values()];
}

/** How many changed pages of a large map are kept: more than any screen has agents. */
const RECENT = 300;

export function applyUpdate(map: KnowledgeMap, update: KnowledgeMapUpdate): KnowledgeMap {
  const { large } = map;
  const here = new Set(map.pages.map((p) => p.id));
  const changed = large ? update.pages.filter((p) => here.has(p.id)) : update.pages;
  const { totals, links } = update;
  const gone = new Set(update.removed);
  const relinked = new Set([...(links?.of ?? []), ...gone]);
  return {
    ...map,
    totals: totals
      ? {
          pages: totals.pages,
          test: totals.test,
          topics: merged(map.totals.topics, totals.topics, totals.gone.topics),
          agents: merged(map.totals.agents, totals.agents, totals.gone.agents),
        }
      : map.totals,
    pages: merged(map.pages, changed, update.removed),
    links: relinked.size
      ? [
          ...map.links.filter((l) => !relinked.has(l.from) && !gone.has(l.to)),
          ...(links?.links ?? []),
        ]
      : map.links,
    ...(large
      ? {
          large: {
            ...large,
            // Taken out first, so a page that changed again is the last one.
            recent: merged(
              merged(
                large.recent,
                [],
                update.pages.map((p) => p.id),
              ),
              update.pages,
              update.removed,
            ).slice(-RECENT),
          },
        }
      : {}),
  };
}

const API = '/api/agent-controller/knowledge';
/** Wait this long before asking again for pages that did not come. */
export const RETRY_MS = 5_000;
/** Changes come in bursts: a large map's pages are asked for again after the first one. */
const AGAIN_MS = 1_000;

/** Something of a large map, for a scope and with more in the query. */
export async function fetchPart<T>(
  what: 'pages' | 'table',
  scope: Scope,
  more: Record<string, string | number>,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams(queryOf(scope, Date.now()));
  for (const [name, value] of Object.entries(more)) query.set(name, `${value}`);
  const res = await fetch(`${API}/${what}${query.size ? `?${query}` : ''}`, {
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as T;
}

/** What a search of the map found, as the server's map-types.ts has it. */
export type MapFound = {
  /** The pages with every word in their name, text or notes. */
  matches: { id: string; name: string }[];
  /** Pages without the words that are near in meaning. */
  related: { id: string; name: string }[];
  /** There are more pages with the words than were looked through. */
  more?: true;
};

/** Search the map. Null when the server has no map. */
export async function findPages(question: string, signal: AbortSignal): Promise<MapFound | null> {
  const res = await fetch(`${API}/find?q=${encodeURIComponent(question)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as MapFound;
}

/** Pages of a large map from `offset` on, the most read first. */
export const fetchPages = (scope: Scope, offset = 0, signal?: AbortSignal) =>
  fetchPart<PageList>('pages', scope, offset ? { offset } : {}, signal);

/**
 * The map, live. `map` is undefined until the first snapshot. While `connected` is false
 * the map may be out of date; the next connection starts with a fresh one. A small map has
 * every page. A large one has the first pages of `scope`; `view` is that part, counted, and
 * undefined on a small map. While `loading`, it is still the part asked for before.
 */
export function useKnowledgeMap(scope: Scope = {}) {
  const [map, setMap] = useState<KnowledgeMap>();
  const [connected, setConnected] = useState(false);
  /** Counts what makes a large map's pages out of date: a snapshot, or a change. */
  const [asks, setAsks] = useState(0);

  useEffect(() => {
    let again: ReturnType<typeof setTimeout> | undefined;
    const stop = openLiveFeed({
      url: `${API}/feed`,
      on: {
        snapshot: ({ totals, pages, links }: KnowledgeMapStart) => {
          if (pages) {
            setMap({ totals, pages, links: links ?? [] });
            return;
          }
          // The pages on screen stay until the new ones are here.
          setMap((before) => ({
            ...(before ?? { pages: [], links: [] }),
            totals,
            large: before?.large ?? { recent: [] },
          }));
          setAsks((n) => n + 1);
        },
        update: (update: KnowledgeMapUpdate) => {
          setMap((before) => before && applyUpdate(before, update));
          again ??= setTimeout(() => {
            again = undefined;
            setAsks((n) => n + 1);
          }, AGAIN_MS);
        },
      },
      onConnected: setConnected,
    });
    return () => {
      clearTimeout(again);
      stop();
    };
  }, []);

  const large = Boolean(map?.large);
  // Not the time itself, or every render would ask again.
  const key = queryOf(scope, 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `scope`, and `asks` is the trigger
  useEffect(() => {
    if (!large) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const { pages, links, ...part } = await fetchPages(scope, 0, stop.signal);
        if (stop.signal.aborted) return;
        setMap(
          (before) =>
            before?.large && {
              ...before,
              pages,
              links,
              large: { ...before.large, part: { ...part, scope } },
            },
        );
      } catch {
        if (!stop.signal.aborted) retry = setTimeout(ask, RETRY_MS);
      }
    };
    void ask();
    return () => {
      stop.abort();
      clearTimeout(retry);
    };
  }, [large, asks, key]);

  const view = useMemo((): PageView | undefined => {
    if (!map?.large) return undefined;
    const { pages, links, totals } = map;
    const { part } = map.large;
    // The whole map's counts are live, and here before its pages are.
    if (!key || !part || !queryOf(part.scope, 0)) {
      const { topics, agents, pages: total } = totals;
      return {
        scope: {},
        pages,
        links,
        total,
        topics,
        agents: part?.agents ?? agents,
        ...(part?.looks ? { looks: part.looks } : {}),
      };
    }
    return { ...part, topics: part.topics ?? [], pages, links };
  }, [map, key]);
  return { map, view, connected, loading: Boolean(view) && queryOf(view?.scope ?? {}, 0) !== key };
}
