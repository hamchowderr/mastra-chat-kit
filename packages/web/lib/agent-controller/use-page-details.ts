'use client';

// One knowledge page with everything about it (bead mastra-chat-kit-m7r.5), from
// GET /agent-controller/knowledge/pages/:id (server lib/knowledge-map.ts).

import { useCallback, useEffect, useState } from 'react';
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
  /** The most read ones, when there are many. */
  linkedFrom: string[];
  linkedFromTotal: number;
  /** The pages named above, which a large map may not have loaded. */
  related: MapPage[];
  /** Newest first. */
  changes: PageChange[];
  opens: { agentId: string; at: number; thread?: MapThread }[];
  /** What the signed-in user may do with the page. The server checks again on each change. */
  can: { note: boolean; edit: boolean; delete: boolean };
};

async function readPage(id: string, signal?: AbortSignal): Promise<PageDetails> {
  const res = await fetch(`/api/agent-controller/knowledge/pages/${encodeURIComponent(id)}`, {
    cache: 'no-store',
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return (await res.json()) as PageDetails;
}

/** The details of page `id`, read again whenever the live `map` changes, or on `reload`. */
export function usePageDetails(id: string | undefined, map: KnowledgeMap | undefined) {
  const [state, setState] = useState<{ id: string; details?: PageDetails; failed?: true }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed map is the re-read trigger
  useEffect(() => {
    if (!id) return;
    const stop = new AbortController();
    readPage(id, stop.signal)
      .then((details) => {
        if (!stop.signal.aborted) setState({ id, details });
      })
      .catch(() => {
        if (!stop.signal.aborted) setState({ id, failed: true });
      });
    return () => stop.abort();
  }, [id, map]);

  /** Resolves with the page as it is now, or undefined when it can't be read. */
  const reload = useCallback(async () => {
    if (!id) return undefined;
    const details = await readPage(id).catch(() => undefined);
    // Unless another page was opened meanwhile.
    if (details) setState((now) => (now?.id === id ? { id, details } : now));
    return details;
  }, [id]);

  // Never another page's details while this one's load.
  const now = state?.id === id ? state : undefined;
  return { details: now?.details, failed: Boolean(now?.failed), reload };
}
