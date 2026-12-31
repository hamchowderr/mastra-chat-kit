import type {
  KnowledgeMapStart,
  MapConversation,
  MapLink,
  MapPage,
  MapReader,
  MapTopic,
  MapTotals,
} from '@/lib/agent-controller/use-knowledge-map';

/** The totals the server counts (its lib/map-totals.ts), for made-up pages. */
export function totalsOf(pages: MapPage[]): MapTotals {
  const topics = new Map<string, MapTopic>();
  const agents = new Map<string, MapReader>();
  for (const page of pages) {
    const id = page.topicId ?? '';
    const top = pages.find((p) => p.id === id);
    const topic = topics.get(id) ?? {
      id,
      name: top?.name ?? '',
      createdAt: top?.createdAt ?? 0,
      pages: 0,
      readers: {},
      ...(top?.own ? { own: true as const } : {}),
      ...(top?.test ? { test: true as const } : {}),
    };
    topics.set(id, { ...topic, pages: topic.pages + 1 });
    for (const [agentId, { count, last }] of Object.entries(page.opens)) {
      const before = agents.get(agentId);
      agents.set(agentId, {
        id: agentId,
        pages: (before?.pages ?? 0) + 1,
        count: (before?.count ?? 0) + count,
        last: Math.max(before?.last ?? 0, last),
        topicId: id,
      });
    }
  }
  return {
    pages: pages.length,
    test: pages.filter((p) => p.test).length,
    topics: [...topics.values()],
    agents: [...agents.values()],
  };
}

/** What the server starts a small map with. */
export const startOf = (
  pages: MapPage[],
  links: MapLink[] = [],
  conversations: MapConversation[] = [],
): KnowledgeMapStart => ({ totals: totalsOf(pages), pages, links, conversations });
