// What the knowledge map draws when there are more pages or agents than it has room for (bead
// mastra-chat-kit-m7r.14): pages gather into topics, and agents into groups by the topic they
// read most. No UI.

import { hasLook, type Look, looksOf } from './knowledge-compare';
import { matches, type PageFilters } from './knowledge-pages';
import { NO_TOPIC, readersOf, readsOf } from './knowledge-readers';
import type { MapLink, MapPage, MapReader, MapTopic } from './use-knowledge-map';

/** The most the map draws at once: agents or groups, pages, and topics. */
export const LIMITS = {
  large: { agents: 12, pages: 40, topics: 40 },
  /** With an agent's card beside the map. As many pages, so none are gathered when it opens. */
  beside: { agents: 12, pages: 40, topics: 16 },
  /** In a narrow or low window. */
  medium: { agents: 8, pages: 28, topics: 16 },
  /** On a phone. */
  small: { agents: 6, pages: 20, topics: 9 },
} as const;

/** Which groups' pages to ask the server for: one's, by its topic, or all after the first few. */
type GroupQuery = { group: string } | { groupsAfter: number };

/** The groups that are not made by a topic: agents that read nothing, and the last ones. */
const NEW = 'g:new';
export const REST = 'g:rest';

/** `most`: how many groups there are at most. */
export function groupQuery(groupId: string, most: number): GroupQuery | undefined {
  if (groupId === NEW) return undefined;
  return groupId === REST ? { groupsAfter: most - 1 } : { group: groupId.slice(2) };
}

/** Agents that stand on the map as one. */
export type Group = {
  id: string;
  name: string;
  /** Agent ids, the one that reads most first. */
  members: string[];
  /** Missing for agents that have read nothing. */
  query?: GroupQuery;
  /** Several groups in one: it has no color of its own. */
  rest?: true;
};

/** Which pages the map is about; empty for all of them. */
export type Scope = {
  agentId?: string;
  /** Another agent that has read them too. */
  withId?: string;
  /** Empty for the pages without a topic. */
  topicId?: string;
  group?: Pick<Group, 'id' | 'members' | 'query'>;
  filters?: PageFilters;
  look?: Look;
  /** The ones the agent read last come first, not those it read most. */
  latest?: true;
};

/** The pages of a scope, and what is in all of them. */
export type PageView = {
  scope: Scope;
  /** The most read first; of a large map, only the first ones. */
  pages: MapPage[];
  links: MapLink[];
  /** How many there are in all. */
  total: number;
  topics: MapTopic[];
  /** The agents that read the most of them, that one first. */
  agents: Pick<MapReader, 'id' | 'pages'>[];
  /** How many there are of each, whichever one is asked for. Missing until a large map's are here. */
  looks?: Record<Look, number>;
};

const DAY = 24 * 3_600_000;

/** The scope as the server's page list takes it. */
export function queryOf(scope: Scope, now: number): string {
  const { agentId, withId, topicId, group, filters, look, latest } = scope;
  const query = new URLSearchParams();
  if (agentId !== undefined) query.set('agent', agentId);
  if (withId !== undefined) query.set('with', withId);
  if (topicId !== undefined) query.set('topic', topicId);
  for (const [name, value] of Object.entries(group?.query ?? {})) query.set(name, `${value}`);
  if (filters && filters.writtenBy !== 'all') query.set('by', filters.writtenBy);
  if (filters?.days) query.set('since', `${now - filters.days * DAY}`);
  if (look) query.set('look', look);
  if (latest) query.set('order', 'latest');
  return query.toString();
}

/** The scope's part of a map that has every page. The server counts the same for a large one. */
export function viewOf(
  all: { pages: MapPage[]; links: MapLink[]; topics: MapTopic[] },
  scope: Scope,
  now: number,
): PageView {
  const { agentId, withId, topicId, group, filters, look, latest } = scope;
  const found = all.pages.filter(
    (p) =>
      (agentId === undefined || p.opens[agentId]) &&
      (withId === undefined || p.opens[withId]) &&
      (topicId === undefined || (p.topicId ?? '') === topicId) &&
      (!group?.query || group.members.some((id) => p.opens[id])) &&
      (!filters || matches(p, now, filters)),
  );
  const picked = [agentId, withId].filter((id) => id !== undefined);
  const asked = picked.length ? picked : group?.query && group.members;
  const pages = look ? found.filter((p) => hasLook(p, look, asked)) : found;
  const reads = new Map(
    pages.map((p) => [
      p.id,
      agentId === undefined ? readsOf(p) : (p.opens[agentId]?.[latest ? 'last' : 'count'] ?? 0),
    ]),
  );
  pages.sort((a, b) => (reads.get(b.id) ?? 0) - (reads.get(a.id) ?? 0) || (a.id < b.id ? -1 : 1));
  const topics = new Map<string, MapTopic>();
  const agents = new Map<string, number>();
  for (const page of pages) {
    const id = page.topicId ?? '';
    const topic = topics.get(id) ?? {
      ...(all.topics.find((t) => t.id === id) ?? { id, name: '', createdAt: 0 }),
      pages: 0,
      reads: 0,
      readers: {},
    };
    delete topic.groups;
    topics.set(id, topic);
    topic.pages += 1;
    const readers = { ...topic.readers };
    for (const [agent, { count, last }] of Object.entries(page.opens)) {
      const before = readers[agent];
      topic.reads += count;
      readers[agent] = {
        count: (before?.count ?? 0) + count,
        last: Math.max(before?.last ?? 0, last),
      };
      agents.set(agent, (agents.get(agent) ?? 0) + 1);
    }
    topic.readers = readers;
  }
  return {
    scope,
    pages,
    links: all.links,
    total: pages.length,
    topics: [...topics.values()],
    agents: [...agents]
      .map(([id, count]) => ({ id, pages: count }))
      .sort((a, b) => b.pages - a.pages || (a.id < b.id ? -1 : 1)),
    looks: looksOf(found, asked),
  };
}

/**
 * The agents in at most `most` groups, the largest first, then those that have read nothing.
 * `readers` has those that have. The order is the server's (its lib/map-totals.ts, groupsOf).
 */
export function groupsOf(
  agentIds: string[],
  readers: MapReader[],
  topics: Pick<MapTopic, 'id' | 'name'>[],
  most: number,
): Group[] {
  const byTopic = new Map<string, MapReader[]>();
  for (const reader of readers) {
    byTopic.set(reader.topicId, [...(byTopic.get(reader.topicId) ?? []), reader]);
  }
  const groups = [...byTopic]
    .sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))
    .map(
      ([topicId, members]): Group => ({
        id: `g:${topicId}`,
        name: `${topics.find((t) => t.id === topicId)?.name || NO_TOPIC} agents`,
        members: members.sort((a, b) => b.count - a.count).map((a) => a.id),
        query: { group: topicId },
      }),
    );
  const read = new Set(readers.map((r) => r.id));
  const idle = agentIds.filter((id) => !read.has(id));
  if (groups.length + (idle.length ? 1 : 0) > most) {
    const others = groups.splice(most - 1).flatMap((g) => g.members);
    return [
      ...groups,
      {
        id: REST,
        name: 'Other agents',
        members: [...others, ...idle],
        query: { groupsAfter: most - 1 },
        rest: true,
      },
    ];
  }
  return idle.length ? [...groups, { id: NEW, name: 'New agents', members: idle }] : groups;
}

/** One round mark in the middle of the map. */
export type Mark = {
  id: string;
  name: string;
  /** Reads by those around the map, by the id of the agent or group. */
  reads: Record<string, number>;
  /** Reads by all others. */
  others: number;
} & (
  | { kind: 'page'; page: MapPage }
  | { kind: 'topic'; topicId: string; pages: number }
  /** What has no room on the map: this many pages or topics. */
  | { kind: 'more'; of: 'pages' | 'topics'; count: number }
);

/** A topic's id among the marks. */
export const topicMark = (topicId: string) => `t:${topicId}`;
export const topicName = (topic: Pick<MapTopic, 'name'> | undefined) => topic?.name || NO_TOPIC;

export function pageMark(page: MapPage, unitOf: ReadonlyMap<string, string>): Mark {
  return {
    id: page.id,
    kind: 'page',
    name: page.name,
    page,
    ...shared(
      readersOf(page).map((id) => [unitOf.get(id), page.opens[id]?.count ?? 0]),
      readsOf(page),
    ),
  };
}

/** `all`: reads by anyone. What has no unit is the others'. */
function shared(parts: [string | undefined, number][], all: number) {
  const reads: Record<string, number> = {};
  let others = all;
  for (const [unit, count] of parts) {
    if (unit === undefined) continue;
    reads[unit] = (reads[unit] ?? 0) + count;
    others -= count;
  }
  return { reads, others };
}

function topicMarkOf(
  topic: MapTopic,
  unitOf: ReadonlyMap<string, string>,
  grouped: ReadonlyMap<string, string> | undefined,
): Mark {
  const parts: [string | undefined, number][] =
    grouped && topic.groups
      ? Object.entries(topic.groups).map(([of, count]) => [grouped.get(of), count])
      : Object.entries(topic.readers ?? {}).map(([id, { count }]) => [unitOf.get(id), count]);
  // A share too thin to see is one of the others'.
  const largest = Math.max(...parts.map(([, count]) => count));
  const seen = parts.filter(([, count]) => count >= topic.reads * 0.03 || count === largest);
  return {
    id: topicMark(topic.id),
    kind: 'topic',
    name: topicName(topic),
    topicId: topic.id,
    pages: topic.pages,
    ...shared(seen, topic.reads),
  };
}

const moreMark = (of: 'pages' | 'topics', count: number): Mark => ({
  id: 'more',
  kind: 'more',
  name: of === 'topics' ? 'more topics' : 'more pages',
  of,
  count,
  reads: {},
  others: 0,
});

/**
 * The marks for a view: its pages, or its topics when there are too many. A topic that was
 * opened always shows pages. What has no room is one last mark, "N more".
 * `unitOf`: agent id to the id it stands on the map as. `groups`: those around the map.
 */
export function marksOf(
  view: PageView,
  unitOf: ReadonlyMap<string, string>,
  groups: Group[] | undefined,
  most: { pages: number; topics: number },
): { marks: Mark[]; left: MapTopic[] } {
  const { pages, total, scope } = view;
  // By time there is no "more": the map shows the last ones.
  if (scope.latest)
    return { marks: pages.slice(0, most.pages).map((p) => pageMark(p, unitOf)), left: [] };
  if (total <= most.pages || scope.topicId !== undefined) {
    const cut = total > most.pages ? most.pages - 1 : total;
    const marks = pages.slice(0, cut).map((p) => pageMark(p, unitOf));
    return { marks: cut < total ? [...marks, moreMark('pages', total - cut)] : marks, left: [] };
  }
  const topics = [...view.topics].sort((a, b) => b.pages - a.pages || (a.id < b.id ? -1 : 1));
  const cut = topics.length > most.topics ? most.topics - 1 : topics.length;
  const left = topics.slice(cut);
  // The server counts a topic's reads by the topic the readers read most.
  const grouped =
    groups &&
    new Map(
      groups.flatMap(({ id, query }) => (query && 'group' in query ? [[query.group, id]] : [])),
    );
  const marks = topics.slice(0, cut).map((t) => topicMarkOf(t, unitOf, grouped));
  return { marks: left.length ? [...marks, moreMark('topics', left.length)] : marks, left };
}
