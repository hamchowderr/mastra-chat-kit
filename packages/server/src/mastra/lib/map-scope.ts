/**
 * Which pages of the knowledge map were asked for, and what is counted in them (beads
 * mastra-chat-kit-m7r.14 and .15). The web app counts the same on a map that has every page
 * (its lib/agent-controller/knowledge-view.ts).
 */

import { groupsOf } from './map-totals';
import type { MapLook, MapPage, MapReader, MapTable } from './map-types';

/** Each of these leaves some pages out; with none it is all of them. */
export type MapScope = {
  /** Empty for the pages without a topic. */
  topicId?: string;
  /** Pages this agent has read. */
  agentId?: string;
  /** Pages this other one has read as well. */
  withId?: string;
  /** Pages read by any agent that reads this topic most. */
  group?: string;
  /** The same for every group after this many of the largest. */
  groupsAfter?: number;
  /** Who wrote the page last: agents, or people and folders. */
  writtenBy?: 'agents' | 'people';
  /** Read or changed since then, epoch ms. */
  since?: number;
  look?: MapLook;
};

/** The agents that read a page before its last change, unless the change was their own. */
function behindOn(page: MapPage): string[] {
  // Writing it is no change.
  if (page.updatedAt <= page.createdAt) return [];
  return Object.entries(page.opens)
    .filter(([id, { last }]) => last < page.updatedAt && page.updatedBy !== `agent:${id}`)
    .map(([id]) => id);
}

/** `asked`: whose reads count for `behind`; anyone's without it. */
export function hasLook(page: MapPage, look: MapLook, asked?: string[]): boolean {
  if (look === 'behind') return behindOn(page).some((id) => !asked || asked.includes(id));
  const readers = Object.keys(page.opens).length;
  if (look === 'shared') return readers >= 3;
  return readers === (look === 'one' ? 1 : 0);
}

/**
 * The scope's pages, how many of them each look has before one is picked, and whose pages
 * were asked for. `readers`: every agent that has read something.
 */
export function inScope(pages: Iterable<MapPage>, readers: MapReader[], scope: MapScope) {
  const { agentId, withId, topicId, group, groupsAfter, writtenBy, since, look } = scope;
  const members =
    group === undefined && groupsAfter === undefined
      ? undefined
      : groupsOf(readers).flatMap(([id, ids], i) =>
          id === group || (groupsAfter !== undefined && i >= groupsAfter) ? ids : [],
        );
  const found = [...pages].filter(
    (page) =>
      (agentId === undefined || page.opens[agentId]) &&
      (withId === undefined || page.opens[withId]) &&
      (topicId === undefined || (page.topicId ?? '') === topicId) &&
      (!members || members.some((id) => page.opens[id])) &&
      (!writtenBy || page.updatedBy.startsWith('agent:') === (writtenBy === 'agents')) &&
      (since === undefined ||
        page.updatedAt >= since ||
        Object.values(page.opens).some(({ last }) => last >= since)),
  );
  const picked = [agentId, withId].filter((id) => id !== undefined);
  const asked = picked.length ? picked : members;
  const count = (one: MapLook) => found.filter((page) => hasLook(page, one, asked)).length;
  return {
    found: look ? found.filter((page) => hasLook(page, look, asked)) : found,
    looks: {
      behind: count('behind'),
      shared: count('shared'),
      one: count('one'),
      nobody: count('nobody'),
    },
    asked,
  };
}

/** The table's columns: these agents, or this many of the largest groups and the rest as one. */
export type MapColumns = { agents: string[] } | { groups: number };

/** The most rows. */
const MAX_ROWS = 600;

/** How many pages of each topic every column has read. A page counts once in a column. */
export function tableOf(
  found: MapPage[],
  topics: ReadonlyMap<string, MapPage>,
  readers: MapReader[],
  columns: MapColumns,
): MapTable {
  const columnsOf = new Map<string, string>();
  if ('agents' in columns) for (const id of columns.agents) columnsOf.set(id, id);
  else {
    groupsOf(readers).forEach(([topicId, ids], i) => {
      for (const id of ids) columnsOf.set(id, i < columns.groups ? `g:${topicId}` : 'g:rest');
    });
  }
  const rows = new Map<string, MapTable['rows'][number]>();
  for (const page of found) {
    const topicId = page.topicId ?? '';
    const row = rows.get(topicId) ?? {
      topicId,
      name: topics.get(topicId)?.name ?? '',
      pages: 0,
      by: {},
    };
    rows.set(topicId, row);
    row.pages += 1;
    for (const column of new Set(Object.keys(page.opens).map((id) => columnsOf.get(id)))) {
      if (column !== undefined) row.by[column] = (row.by[column] ?? 0) + 1;
    }
  }
  return {
    rows: [...rows.values()]
      .sort((a, b) => b.pages - a.pages || (a.topicId < b.topicId ? -1 : 1))
      .slice(0, MAX_ROWS),
  };
}
