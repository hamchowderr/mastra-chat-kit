import type { KnowledgeMapUpdate, MapOpens, MapPage, MapTopic, MapTotals } from './map-types';

/**
 * The knowledge map's totals (bead mastra-chat-kit-m7r.12): its topics and agents, counted. The
 * limits keep them under 200 KB for any number of pages; what goes over is left out, the
 * smallest topics and the agents that read least first.
 */
const MAX_TOPICS = 600;
const MAX_AGENTS = 300;
/** This many topics name their readers, and this many readers each: the map has 12 places. */
const TOPICS_WITH_READERS = 100;
const READERS = 12;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

function add(to: Map<string, MapOpens>, id: string, { count, last }: MapOpens) {
  const before = to.get(id);
  to.set(id, { count: (before?.count ?? 0) + count, last: Math.max(before?.last ?? 0, last) });
}
const most = (counts: Map<string, MapOpens>) =>
  [...counts].sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1));

export function totalsOf(pages: ReadonlyMap<string, MapPage>): MapTotals {
  const topics = new Map<string, MapTopic & { reads: Map<string, MapOpens> }>();
  const agents = new Map<string, { pages: number; topics: Map<string, MapOpens> }>();
  let test = 0;
  for (const page of pages.values()) {
    if (page.test) test += 1;
    const id = page.topicId ?? '';
    let topic = topics.get(id);
    if (!topic) {
      const top = pages.get(id);
      topic = {
        id,
        name: top?.name ?? '',
        createdAt: top?.createdAt ?? 0,
        pages: 0,
        ...(top?.own ? { own: true as const } : {}),
        ...(top?.test ? { test: true as const } : {}),
        reads: new Map(),
      };
      topics.set(id, topic);
    }
    topic.pages += 1;
    for (const [agentId, opens] of Object.entries(page.opens)) {
      add(topic.reads, agentId, opens);
      const agent = agents.get(agentId) ?? { pages: 0, topics: new Map() };
      agents.set(agentId, agent);
      agent.pages += 1;
      add(agent.topics, id, opens);
    }
  }
  return {
    pages: pages.size,
    test,
    topics: [...topics.values()]
      .sort((a, b) => b.pages - a.pages || byId(a, b))
      .slice(0, MAX_TOPICS)
      .map(({ reads, ...topic }, i) => ({
        ...topic,
        ...(i < TOPICS_WITH_READERS
          ? { readers: Object.fromEntries(most(reads).slice(0, READERS)) }
          : {}),
      })),
    agents: [...agents]
      .map(([id, agent]) => {
        const read = most(agent.topics);
        return {
          id,
          pages: agent.pages,
          count: read.reduce((sum, [, { count }]) => sum + count, 0),
          last: Math.max(...read.map(([, { last }]) => last)),
          topicId: read[0]?.[0] ?? '',
        };
      })
      .sort((a, b) => b.count - a.count || byId(a, b))
      .slice(0, MAX_AGENTS),
  };
}

function changed<T extends { id: string }>(before: T[], after: T[]) {
  const was = new Map(before.map((item) => [item.id, JSON.stringify(item)]));
  const now = new Set(after.map((item) => item.id));
  return {
    changed: after.filter((item) => was.get(item.id) !== JSON.stringify(item)),
    gone: before.filter((item) => !now.has(item.id)).map((item) => item.id),
  };
}

/** What to send for totals that changed; undefined when they are the same. */
export function totalsUpdate(before: MapTotals, after: MapTotals): KnowledgeMapUpdate['totals'] {
  const topics = changed(before.topics, after.topics);
  const agents = changed(before.agents, after.agents);
  const same =
    before.pages === after.pages &&
    before.test === after.test &&
    ![topics.changed, topics.gone, agents.changed, agents.gone].some((list) => list.length);
  if (same) return undefined;
  return {
    pages: after.pages,
    test: after.test,
    topics: topics.changed,
    agents: agents.changed,
    gone: { topics: topics.gone, agents: agents.gone },
  };
}
