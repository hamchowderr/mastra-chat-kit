'use client';

// Other parts of the knowledge map than the one it draws (bead mastra-chat-kit-m7r.15): what the
// card of an agent and the table show. Counted here when the map has every page, and asked of
// the server when it is a large one. UI-free.

import { useEffect, useMemo, useState } from 'react';
import { type Column, type TableRow, tableOf } from './knowledge-compare';
import { type PageView, queryOf, type Scope, viewOf } from './knowledge-view';
import { fetchPart, type KnowledgeMap, type PageList, RETRY_MS } from './use-knowledge-map';

/**
 * What `ask` answers, again each time a large map's own pages are. `key` says what is asked;
 * without one, nothing. The answer to another key is never returned.
 */
function useAnswer<T>(
  key: string | undefined,
  again: unknown,
  ask: (signal: AbortSignal) => Promise<T>,
): T | undefined {
  const [answer, setAnswer] = useState<{ key: string; value: T }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `ask`, and `again` is the trigger
  useEffect(() => {
    if (key === undefined) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const value = await ask(stop.signal);
        if (!stop.signal.aborted) setAnswer({ key, value });
      } catch {
        if (!stop.signal.aborted) retry = setTimeout(run, RETRY_MS);
      }
    };
    void run();
    return () => {
      stop.abort();
      clearTimeout(retry);
    };
  }, [key, again]);
  return answer && answer.key === key ? answer.value : undefined;
}

/** The first `limit` pages of a scope, and what is in all of them. Without a scope, nothing. */
export function useMapPart(
  map: KnowledgeMap | undefined,
  scope: Scope | undefined,
  limit: number,
  now: number,
): PageView | undefined {
  const large = map?.large;
  const query = scope && queryOf(scope, 0);
  const list = useAnswer(large && scope ? `${query} ${limit}` : undefined, large?.part, (signal) =>
    fetchPart<PageList>('pages', scope ?? {}, { limit }, signal),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `query` stands for `scope`
  return useMemo(() => {
    if (!map || !scope) return undefined;
    if (map.large) return list && { ...list, scope, topics: list.topics ?? [] };
    const { pages, links, totals } = map;
    const view = viewOf({ pages, links, topics: totals.topics }, scope, now);
    return { ...view, pages: view.pages.slice(0, limit) };
  }, [map, query, list, limit, now]);
}

/**
 * The table of a scope. `groups`: the columns are groups, and this many of them, the largest,
 * are not several in one.
 */
export function useMapTable(
  map: KnowledgeMap | undefined,
  scope: Scope | undefined,
  columns: Column[],
  groups: number | undefined,
  now: number,
): TableRow[] | undefined {
  const large = map?.large;
  const query = scope && queryOf(scope, 0);
  const asked: Record<string, string | number> =
    groups === undefined
      ? { columns: columns.map((c) => encodeURIComponent(c.id)).join(',') }
      : { groups };
  const names = JSON.stringify(columns);
  const answer = useAnswer(
    large && scope ? `${query} ${JSON.stringify(asked)}` : undefined,
    large?.part,
    (signal) => fetchPart<{ rows: TableRow[] }>('table', scope ?? {}, asked, signal),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `query` stands for `scope`, and `names` for `columns`
  return useMemo(() => {
    if (!map || !scope) return undefined;
    if (map.large) return answer?.rows;
    const { pages, links, totals } = map;
    const view = viewOf({ pages, links, topics: totals.topics }, scope, now);
    return tableOf(view.pages, totals.topics, columns);
  }, [map, query, answer, names, now]);
}
