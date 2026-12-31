'use client';

// The knowledge map's state (beads mastra-chat-kit-m7r.3 and .12): the pages the signed-in user
// may read with their topic, links and opens, and the whole map counted, kept live from GET
// /agent-controller/knowledge/feed (server routes/knowledge-map.ts). UI-free: a view draws it.

import { useEffect, useRef, useState } from 'react';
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

/** One page in a conversation, by one agent. */
export type MapTouch = { pageId: string; agentId: string; opened?: number; changed?: number };

/** A conversation of the signed-in user's. Its newest page comes first. */
export type MapConversation = { id: string; title: string; pages: MapTouch[] };

/** One agent's reads: how often, and epoch ms of the last. */
export type MapReads = { count: number; last: number };

export type MapTopic = {
  /** The top page's id; empty for the pages without a topic. */
  id: string;
  name: string;
  createdAt: number;
  /** How many pages it has. */
  pages: number;
  /** The agents that read it most, by agent id. Missing where there are too many topics. */
  readers?: Record<string, MapReads>;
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
  /** Every page; on a large map, the pages `useKnowledgeMap` was asked for. */
  pages: MapPage[];
  links: MapLink[];
  /** Newest first. */
  conversations: MapConversation[];
  /** `pages` is not all of them. */
  large?: true;
  /** The pages asked for are not here yet. */
  loading?: true;
};

/** What the server starts with. A large map has only the totals. */
export type KnowledgeMapStart = { totals: MapTotals } & Partial<
  Pick<KnowledgeMap, 'pages' | 'links' | 'conversations'>
>;

/** What changed: pages whole, and the topics and agents whose counts changed. */
export type KnowledgeMapUpdate = {
  pages: MapPage[];
  removed: string[];
  /** Every link that now goes out from the pages in `of`. */
  links?: { of: string[]; links: MapLink[] };
  /** Every conversation, when any changed. */
  conversations?: MapConversation[];
  totals?: MapTotals & { gone: { topics: string[]; agents: string[] } };
};

/** Some pages of a large map, most read first. */
type PageList = Pick<KnowledgeMap, 'pages' | 'links' | 'conversations'>;

function merged<T extends { id: string }>(items: T[], changed: T[], gone: string[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const id of gone) byId.delete(id);
  for (const item of changed) byId.set(item.id, item);
  return [...byId.values()];
}

/** `agentId`: whose pages a large map holds. */
export function applyUpdate(
  map: KnowledgeMap,
  update: KnowledgeMapUpdate,
  agentId?: string,
): KnowledgeMap {
  const here = new Set(map.pages.map((p) => p.id));
  const changed = map.large
    ? update.pages.filter((p) => here.has(p.id) || (agentId && p.opens[agentId]))
    : update.pages;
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
    conversations: update.conversations ?? map.conversations,
  };
}

const API = '/api/agent-controller/knowledge';
/** Wait this long before asking again for pages that did not come. */
const RETRY_MS = 5_000;

/**
 * The map, live. `map` is undefined until the first snapshot. While `connected` is false
 * the map may be out of date; the next connection starts with a fresh one. A small map has
 * every page. A large one has the pages `agentId` has read, the most read first.
 */
export function useKnowledgeMap(agentId = 'chat') {
  const [map, setMap] = useState<KnowledgeMap>();
  const [connected, setConnected] = useState(false);
  /** Counts the snapshots of a large map: each one needs its pages again. */
  const [asks, setAsks] = useState(0);
  const agent = useRef(agentId);
  agent.current = agentId;

  useEffect(
    () =>
      openLiveFeed({
        url: `${API}/feed`,
        on: {
          snapshot: ({ totals, pages, links, conversations }: KnowledgeMapStart) => {
            if (pages) {
              setMap({ totals, pages, links: links ?? [], conversations: conversations ?? [] });
              setAsks(0);
              return;
            }
            // The pages on screen stay until the new ones are here.
            setMap((before) => ({
              ...(before ?? { pages: [], links: [], conversations: [] }),
              totals,
              large: true,
              loading: true,
            }));
            setAsks((n) => n + 1);
          },
          update: (update: KnowledgeMapUpdate) =>
            setMap((before) => before && applyUpdate(before, update, agent.current)),
        },
        onConnected: setConnected,
      }),
    [],
  );

  useEffect(() => {
    if (!asks) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    setMap((before) => before && { ...before, loading: true });
    const ask = async () => {
      try {
        const res = await fetch(`${API}/pages?agent=${encodeURIComponent(agentId)}`, {
          cache: 'no-store',
          signal: stop.signal,
        });
        if (!res.ok) throw new Error(`${res.status}`);
        const { pages, links, conversations } = (await res.json()) as PageList;
        if (stop.signal.aborted) return;
        setMap((before) => {
          if (!before) return before;
          const { loading: _, ...rest } = before;
          return { ...rest, pages, links, conversations };
        });
      } catch {
        if (!stop.signal.aborted) retry = setTimeout(ask, RETRY_MS);
      }
    };
    void ask();
    return () => {
      stop.abort();
      clearTimeout(retry);
    };
  }, [asks, agentId]);

  return { map, connected };
}
