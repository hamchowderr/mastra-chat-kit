'use client';

// A search as the person types. The Knowledge tab lists what the agents' own search finds
// (server routes/knowledge.ts); the knowledge map asks its own. No UI.

import { useEffect, useState } from 'react';
import { type KnowledgeHit, searchKnowledge } from './kit-routes';

/** How long typing must pause before the search runs. */
const DEBOUNCE_MS = 250;

export type TypedSearch<T> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; hits: T }
  | { kind: 'off' }
  | { kind: 'error' };

export type KnowledgeSearch = TypedSearch<KnowledgeHit[]>;

export const useKnowledgeSearch = (query: string): KnowledgeSearch =>
  useTypedSearch(query, searchKnowledge);

/** `ask` answers null when the server has no Knowledge. Give the same function each time. */
export function useTypedSearch<T>(
  query: string,
  ask: (query: string, signal: AbortSignal) => Promise<T | null>,
): TypedSearch<T> {
  const [state, setState] = useState<TypedSearch<T>>({ kind: 'idle' });

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setState({ kind: 'idle' });
      return;
    }
    const aborter = new AbortController();
    const timer = setTimeout(() => {
      setState({ kind: 'loading' });
      ask(q, aborter.signal).then(
        (hits) => {
          if (!aborter.signal.aborted) {
            setState(hits === null ? { kind: 'off' } : { kind: 'done', hits });
          }
        },
        () => {
          if (!aborter.signal.aborted) setState({ kind: 'error' });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      aborter.abort();
    };
  }, [query, ask]);

  return state;
}
