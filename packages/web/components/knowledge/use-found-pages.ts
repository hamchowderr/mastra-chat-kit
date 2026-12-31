'use client';

import { useMemo } from 'react';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { useKnowledgeSearch } from '@/lib/agent-controller/use-knowledge-search';

/**
 * The pages a question finds: by name first, also ones no agent finds (made-up ones), then what
 * agents would find. A page once, though a note on it can match as well.
 */
export function useFoundPages(question: string, pages: MapPage[]) {
  const search = useKnowledgeSearch(question);
  const foundPages = useMemo(() => {
    if (search.kind !== 'done') return [];
    const asked = question.trim().toLowerCase();
    const named = pages.filter((p) => p.name.toLowerCase().includes(asked));
    const hits = search.hits.map((h) => ({ id: h.pageId, name: h.name }));
    return [...new Map([...named, ...hits].map(({ id, name }) => [id, { id, name }])).values()];
  }, [search, question, pages]);
  return { search, foundPages };
}
