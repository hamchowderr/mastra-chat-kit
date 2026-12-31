import type {
  KnowledgeMapUpdate,
  MapOpens,
  MapPage,
  MapReader,
  MapTopic,
  MapTotals,
} from './map-types';

/**
 * The knowledge map's totals (bead mastra-chat-kit-m7r.12): its topics and agents, counted. The
 * limits keep them under 200 KB for any number of pages; what goes over is left out, the
 * smallest topics and the agents that read least first.
 */
const MAX_TOPICS = 600;
const MAX_AGENTS = 300;
/** This many topics name their readers and groups: the map draws 40. It has 12 places. */
const TOPICS_WITH_READERS = 60;
const READERS = 12;
/** Readers of a topic when some agents were asked for: the map shows a large group in turns. */
const READERS_ASKED = 40;

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

function add(to: Map<string, MapOpens>, id: string, { count, last }: MapOpens) {
  const before = to.get(id);
  to.set(id, { count: (before?.count ?? 0) + count, last: Math.max(before?.last ?? 0, last) });
}
const most = (counts: Map<string, MapOpens>) =>
  [...counts].sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1));

/**
 * The agents by the topic they read most, as the map groups them when it has no room for each:
 * the largest group first. The web app has the same order (lib/agent-controller/knowledge-view.ts).
 */
export function groupsOf(agents: Pick<MapReader, 'id' | 'topicId'>[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const { id, topicId } of agents) {
    groups.set(topicId, [...(groups.get(topicId) ?? []), id]);
  }
  return [...groups].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1));
}

/** For counting some pages of the map. Without it they are the whole map. */
type PartOf = {
  /** Every page. */
  all: ReadonlyMap<string, MapPage>;
  /** The topic each agent reads most. */
  mainTopics: ReadonlyMap<string, string>;
  /** The agents whose pages these are. They come first among a topic's readers. */
  asked?: string[] | undefined;
};

export function totalsOf(pages: ReadonlyMap<string, MapPage>, part?: PartOf): MapTotals {
  const { all = pages, mainTopics, asked } = part ?? {};
  const first = new Set(asked);
  const readersOf = (by: Map<string, MapOpens>) => {
    const read = most(by);
    return asked
      ? [...read.filter(([id]) => first.has(id)), ...read.filter(([id]) => !first.has(id))].slice(
          0,
          READERS_ASKED,
        )
      : read.slice(0, READERS);
  };
  const topics = new Map<string, MapTopic & { by: Map<string, MapOpens> }>();
  const agents = new Map<string, { pages: number; topics: Map<string, MapOpens> }>();
  let test = 0;
  for (const page of pages.values()) {
    if (page.test) test += 1;
    const id = page.topicId ?? '';
    let topic = topics.get(id);
    if (!topic) {
      const top = all.get(id);
      topic = {
        id,
        name: top?.name ?? '',
        createdAt: top?.createdAt ?? 0,
        pages: 0,
        reads: 0,
        ...(top?.own ? { own: true as const } : {}),
        ...(top?.test ? { test: true as const } : {}),
        by: new Map(),
      };
      topics.set(id, topic);
    }
    topic.pages += 1;
    for (const [agentId, opens] of Object.entries(page.opens)) {
      topic.reads += opens.count;
      add(topic.by, agentId, opens);
      const agent = agents.get(agentId) ?? { pages: 0, topics: new Map() };
      agents.set(agentId, agent);
      agent.pages += 1;
      add(agent.topics, id, opens);
    }
  }
  const main = (agentId: string) =>
    mainTopics ? mainTopics.get(agentId) : most(agents.get(agentId)?.topics ?? new Map())[0]?.[0];
  const mainOf = new Map([...agents.keys()].map((id) => [id, main(id) ?? '']));
  const grouped = (by: Map<string, MapOpens>) => {
    const groups = new Map<string, number>();
    for (const [agentId, { count }] of by) {
      const group = mainOf.get(agentId) ?? '';
      groups.set(group, (groups.get(group) ?? 0) + count);
    }
    return [...groups].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, READERS);
  };
  return {
    pages: pages.size,
    test,
    topics: [...topics.values()]
      .sort((a, b) => b.pages - a.pages || byId(a, b))
      .slice(0, MAX_TOPICS)
      .map(({ by, ...topic }, i) => ({
        ...topic,
        ...(i < TOPICS_WITH_READERS
          ? {
              readers: Object.fromEntries(readersOf(by)),
              groups: Object.fromEntries(grouped(by)),
            }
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
