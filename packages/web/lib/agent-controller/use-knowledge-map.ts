'use client';

// The knowledge map's state (bead mastra-chat-kit-m7r.3): every page the signed-in user may
// read with its topic, links and opens, kept live from GET /agent-controller/knowledge/feed
// (server routes/knowledge-map.ts). UI-free: a view draws it.

import { useEffect, useState } from 'react';
import { openLiveFeed } from './live-feed';

/** One page, as the server sends it (server lib/knowledge-map.ts). Times are epoch ms. */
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

export type KnowledgeMap = {
  pages: MapPage[];
  links: MapLink[];
  /** Newest first. */
  conversations: MapConversation[];
};

/** What changed: changed pages whole; every link or conversation when any changed. */
export type KnowledgeMapUpdate = {
  pages: MapPage[];
  removed: string[];
  links?: MapLink[];
  conversations?: MapConversation[];
};

export function applyUpdate(map: KnowledgeMap, update: KnowledgeMapUpdate): KnowledgeMap {
  const pages = new Map(map.pages.map((p) => [p.id, p]));
  for (const id of update.removed) pages.delete(id);
  for (const page of update.pages) pages.set(page.id, page);
  return {
    pages: [...pages.values()],
    links: update.links ?? map.links,
    conversations: update.conversations ?? map.conversations,
  };
}

/**
 * The map, live. `map` is undefined until the first snapshot. While `connected` is false
 * the map may be out of date; the next connection starts with a fresh one.
 */
export function useKnowledgeMap(url = '/api/agent-controller/knowledge/feed') {
  const [map, setMap] = useState<KnowledgeMap>();
  const [connected, setConnected] = useState(false);

  useEffect(
    () =>
      openLiveFeed({
        url,
        on: {
          snapshot: ({ pages, links, conversations = [] }: KnowledgeMap) =>
            setMap({ pages, links, conversations }),
          update: (update: KnowledgeMapUpdate) =>
            setMap((before) => before && applyUpdate(before, update)),
        },
        onConnected: setConnected,
      }),
    [url],
  );

  return { map, connected };
}
