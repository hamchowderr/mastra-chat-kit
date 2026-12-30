'use client';

// One knowledge page with everything about it (bead mastra-chat-kit-m7r.5), from
// GET /agent-controller/knowledge/pages/:id (server lib/knowledge-map.ts).

import { useEffect, useState } from 'react';
import type { KnowledgeMap, MapPage } from './use-knowledge-map';

/** A conversation of the signed-in user's. */
export type MapThread = { id: string; title: string };

export type MapNote = { id: string; text: string; by: string; at: number; thread?: MapThread };

export type PageChange = {
  id: string;
  action: string;
  by: string;
  at: number;
  thread?: MapThread;
};

export type PageDetails = {
  page: MapPage & { body: string; version: number };
  notes: MapNote[];
  /** Notes on other pages that mention this one. */
  mentions: (MapNote & { pageId: string })[];
  linksTo: string[];
  linkedFrom: string[];
  /** Newest first. */
  changes: PageChange[];
  opens: { agentId: string; at: number; thread?: MapThread }[];
};

/** The details of page `id`, read again whenever the live `map` changes. */
export function usePageDetails(id: string | undefined, map: KnowledgeMap | undefined) {
  const [state, setState] = useState<{ id: string; details?: PageDetails; failed?: true }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed map is the re-read trigger
  useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    fetch(`/api/agent-controller/knowledge/pages/${encodeURIComponent(id)}`, {
      cache: 'no-store',
      signal: stop.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        const details = (await res.json()) as PageDetails;
        if (!stop.signal.aborted) setState({ id, details });
      })
      .catch(() => {
        if (!stop.signal.aborted) setState({ id, failed: true });
      });
    return () => stop.abort();
  }, [id, map]);

  // Never another page's details while this one's load.
  return state?.id === id ? { details: state?.details, failed: Boolean(state?.failed) } : {};
}
