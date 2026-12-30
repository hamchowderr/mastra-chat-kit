// Where everything goes in the knowledge map's Links view (bead mastra-chat-kit-m7r.6): one
// page in the middle, the pages linked with it around it, and the pages linked with those
// outside. Nothing farther. Plain numbers, no UI.

import { overlapScale, type PlacedPage } from './knowledge-circle';
import type { MapLink, MapPage } from './use-knowledge-map';

/** The two ovals, wide as the drawing is: across, then down. */
const OVALS = { 1: [215, 165], 2: [425, 335] } as const;
const MIDDLE = 26;
const SMALLEST = 11;
const LARGEST = 22;

export type LinkedPage = PlacedPage & {
  /** Links between this page and the one in the middle. */
  step: 0 | 1 | 2;
};
export type Links = {
  marks: LinkedPage[];
  /** One per pair of linked pages, whichever way the link goes. */
  lines: { a: LinkedPage; b: LinkedPage }[];
};

/** The pages linked with each page, both ways. */
export function neighborsOf(links: MapLink[]): Map<string, Set<string>> {
  const near = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const set = near.get(from);
    if (set) set.add(to);
    else near.set(from, new Set([to]));
  };
  for (const { from, to } of links) {
    if (from === to) continue;
    add(from, to);
    add(to, from);
  }
  return near;
}

const FULL = 2 * Math.PI;

/** The middle of several directions. */
function average(angles: number[]): number {
  return Math.atan2(
    angles.reduce((sum, a) => sum + Math.sin(a), 0),
    angles.reduce((sum, a) => sum + Math.cos(a), 0),
  );
}

export function linksAround(
  pages: MapPage[],
  links: MapLink[],
  middleId: string,
  agentId: string,
): Links {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const middle = byId.get(middleId);
  if (!middle) return { marks: [], lines: [] };
  const near = neighborsOf(links);
  const around = (id: string) => [...(near.get(id) ?? [])].filter((n) => byId.has(n));

  const opensOf = (page: MapPage) => page.opens[agentId]?.count ?? 0;
  const most = Math.max(1, ...pages.map(opensOf));
  const place = (page: MapPage, step: 0 | 1 | 2, angle = 0): LinkedPage => {
    const [across, down] = step ? OVALS[step] : [0, 0];
    const opens = opensOf(page);
    return {
      page,
      step,
      x: Math.cos(angle) * across,
      y: Math.sin(angle) * down,
      r: step ? SMALLEST + (LARGEST - SMALLEST) * Math.sqrt(opens / most) : MIDDLE,
      opens,
    };
  };

  const marks = [place(middle, 0)];
  const first = around(middleId)
    .flatMap((id) => byId.get(id) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));
  // From the top, clockwise.
  const angles = new Map(first.map((p, i) => [p.id, (i / first.length) * FULL - FULL / 4]));
  for (const page of first) marks.push(place(page, 1, angles.get(page.id)));

  // Each outer page goes near the pages it is linked with, evenly spread.
  const outer = [...new Set(first.flatMap((p) => around(p.id)))]
    .filter((id) => id !== middleId && !angles.has(id))
    .flatMap((id) => {
      const page = byId.get(id);
      const toward = average(around(id).flatMap((n) => angles.get(n) ?? []));
      return page ? [{ page, toward }] : [];
    })
    .sort((a, b) => a.toward - b.toward || a.page.name.localeCompare(b.page.name));
  const even = (i: number) => (i / outer.length) * FULL;
  const turn = average(outer.map(({ toward }, i) => toward - even(i)));
  outer.forEach(({ page }, i) => {
    marks.push(place(page, 2, even(i) + turn));
  });

  const scale = overlapScale(marks);
  for (const mark of marks) mark.r *= scale;

  const lines = marks.flatMap((a, i) =>
    marks.slice(i + 1).flatMap((b) => (near.get(a.page.id)?.has(b.page.id) ? [{ a, b }] : [])),
  );
  return { marks, lines };
}

/** The page Links starts from when none was selected: the one with the most links. */
export function mostLinked(pages: MapPage[], links: MapLink[]): string | undefined {
  const near = neighborsOf(links);
  const count = (page: MapPage) => near.get(page.id)?.size ?? 0;
  return pages.reduce<MapPage | undefined>(
    (best, page) => (best && count(best) >= count(page) ? best : page),
    undefined,
  )?.id;
}
