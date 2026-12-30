'use client';

// Knowledge search as the person types, for the Knowledge tab and the knowledge map's ask
// box: the pages the agents' own search finds (server routes/knowledge.ts). No UI.

import { useEffect, useState } from 'react';
import { type KnowledgeHit, searchKnowledge } from './kit-routes';

/** How long typing must pause before the search runs. */
const DEBOUNCE_MS = 250;

export type KnowledgeSearch =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; hits: KnowledgeHit[] }
  | { kind: 'off' }
  | { kind: 'error' };

export function useKnowledgeSearch(query: string): KnowledgeSearch {
  const [state, setState] = useState<KnowledgeSearch>({ kind: 'idle' });

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setState({ kind: 'idle' });
      return;
    }
    const aborter = new AbortController();
    const timer = setTimeout(() => {
      setState({ kind: 'loading' });
      searchKnowledge(q, aborter.signal).then(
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
  }, [query]);

  return state;
}
