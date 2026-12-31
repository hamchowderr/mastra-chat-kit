// What the knowledge map's filters and its table count (bead mastra-chat-kit-m7r.15). The server
// counts the same for a map with more pages than it sends (its lib/map-scope.ts). No UI.

import { behindOn, readersOf } from './knowledge-readers';
import type { MapPage, MapTopic } from './use-knowledge-map';

/**
 * What a page can stand out by: changed since an agent read it, read by three or more, by only
 * one, or by nobody.
 */
export const LOOKS = ['behind', 'shared', 'one', 'nobody'] as const;
export type Look = (typeof LOOKS)[number];

/** `asked`: whose reads count for `behind`; anyone's without it. */
export function hasLook(page: MapPage, look: Look, asked?: string[]): boolean {
  if (look === 'behind') return behindOn(page).some((id) => !asked || asked.includes(id));
  const readers = readersOf(page).length;
  if (look === 'shared') return readers >= 3;
  return readers === (look === 'one' ? 1 : 0);
}

/** How many of the pages each look has. */
export const looksOf = (pages: MapPage[], asked?: string[]) =>
  Object.fromEntries(
    LOOKS.map((look) => [look, pages.filter((p) => hasLook(p, look, asked)).length]),
  ) as Record<Look, number>;

/** An agent, or the agents of a group, as a column of the table. */
export type Column = { id: string; members: string[] };
/** A topic, and how many of its pages each column has read, by the column's id. */
export type TableRow = { topicId: string; name: string; pages: number; by: Record<string, number> };

export const hasRead = (page: MapPage, { members }: Column) => members.some((id) => page.opens[id]);

/** Topics with the most pages first. A page counts once in a column. */
export function tableOf(
  pages: MapPage[],
  topics: Pick<MapTopic, 'id' | 'name'>[],
  columns: Column[],
): TableRow[] {
  const rows = new Map<string, TableRow>();
  for (const page of pages) {
    const topicId = page.topicId ?? '';
    const name = topics.find((t) => t.id === topicId)?.name ?? '';
    const row = rows.get(topicId) ?? { topicId, name, pages: 0, by: {} };
    rows.set(topicId, row);
    row.pages += 1;
    for (const column of columns) {
      if (hasRead(page, column)) row.by[column.id] = (row.by[column.id] ?? 0) + 1;
    }
  }
  return [...rows.values()].sort((a, b) => b.pages - a.pages || (a.topicId < b.topicId ? -1 : 1));
}
