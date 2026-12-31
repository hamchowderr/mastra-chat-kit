// Where one agent's pages go on the knowledge map when they lie by time (bead
// mastra-chat-kit-m7r.15): the agent in the middle, and around it four rings, the pages it read
// last nearest to it. Plain numbers in pixels from the top left, no UI: a component draws them.

import type { LayoutAgent, MapLayout, Ring } from './knowledge-layout';
import { type Box, short, widthOf } from './knowledge-names';

const DAY = 24 * 3_600_000;
/** How long ago the pages of each ring were read, at most. */
export const RINGS = [
  { days: 1, name: 'Last 24 hours' },
  { days: 7, name: 'Last 7 days' },
  { days: 14, name: 'Last 14 days' },
  { days: Number.POSITIVE_INFINITY, name: 'Longer ago' },
] as const;

export const ringOf = (last: number, now: number): number =>
  RINGS.findIndex(({ days }) => now - last < days * DAY);

/** Free space between two pages. */
const GAP = 5;
/** Half the height of a ring's name. */
const NAME = 9;

const clamp = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, value));
const clear = ({ left, right, top, bottom }: Box, x: number, y: number, by: number) =>
  Math.hypot(x - clamp(x, left, right), y - clamp(y, top, bottom)) >= by;

/** `count` places on an ellipse, evenly spread over where `free` says there is room. */
function spread(
  count: number,
  [cx, cy, rx, ry]: [number, number, number, number],
  space: number,
  free: (x: number, y: number) => boolean,
): [number, number][] {
  const steps = 720;
  const room: { x: number; y: number; at: number }[] = [];
  let at = 0;
  let last: [number, number] | undefined;
  for (let i = 0; i < steps; i++) {
    const angle = -Math.PI / 2 + (i / steps) * 2 * Math.PI;
    const [x, y] = [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
    if (last && free(x, y)) at += Math.hypot(x - last[0], y - last[1]);
    if (free(x, y)) room.push({ x, y, at });
    last = [x, y];
  }
  const most = Math.min(count, Math.floor(at / space));
  return Array.from({ length: most }, (_, i) => {
    const want = ((i + 0.5) / most) * at;
    const place = room.find((p) => p.at >= want) ?? room.at(-1);
    return [place?.x ?? cx, place?.y ?? cy];
  });
}

/** `pages` with how big each one is drawn and its ring, the last read first. */
export function layoutRings(
  width: number,
  height: number,
  agent: LayoutAgent,
  pages: { id: string; r: number; ring: number }[],
  small = false,
): MapLayout {
  const [cx, cy] = [width / 2, height / 2];
  const face = clamp(Math.min(width, height) * 0.075, small ? 20 : 26, 44);
  const size = small ? 13.5 : 16;
  const label = short(agent.name, small ? 12 : 18);
  const half = (widthOf(label) * (size / 14) * 1.04) / 2 + 2;
  const top = cy + face + 7;
  const labelBox = { left: cx - half, right: cx + half, top, bottom: top + size * 1.3 };
  const [outX, outY] = [Math.max(1, cx - (small ? 8 : 24)), Math.max(1, cy - NAME - 2)];

  const place = (scale: number, force: boolean): MapLayout | undefined => {
    const r = pages.map((p) => Math.max(4, p.r * scale));
    const line = 2 * Math.max(4, ...r) + GAP;
    // Rings are counted along the shorter side: along the other there is only more room.
    const across = Math.min(outX, outY);
    const from = Math.max(
      (across * (labelBox.bottom - cy + line / 2 + 4)) / outY,
      (across * (Math.max(face, half) + line / 2 + 4)) / outX,
    );
    const least = 2 * NAME + 4;
    const wide = (lines: number) => Math.max(least, lines * line);

    // How many lines each ring needs, then the space that is left between them.
    const needs = [1, 1, 1, 1];
    const run = (extra: number) => {
      let at = from - line / 2;
      const rings: Ring[] = [];
      const placed: { id: string; x: number; y: number; r: number }[] = [];
      let missing: number | undefined;
      const ends = needs.map((lines) => {
        at += wide(lines) + extra;
        return at;
      });
      RINGS.forEach(({ name }, k) => {
        const part = (ends[k] ?? 0) / across;
        const y = cy - part * outY;
        const w = widthOf(name) / 2 + 4;
        const box = { left: cx - w, right: cx + w, top: y - NAME, bottom: y + NAME };
        rings.push({ name, rx: part * outX, ry: part * outY, y, box });
      });
      const free = (by: number) => (x: number, y: number) =>
        rings.every(({ box }) => clear(box, x, y, by)) && clear(labelBox, x, y, by);
      RINGS.forEach((_, k) => {
        const mine = pages.flatMap((p, i) => (p.ring === k ? [{ id: p.id, r: r[i] ?? 4 }] : []));
        const lines = needs[k] ?? 1;
        const start = k ? (ends[k - 1] ?? 0) : from - line / 2;
        const band = (ends[k] ?? 0) - start;
        // Longer lines take more of them.
        const share = Array.from({ length: lines }, (_, i) => start + ((i + 0.5) / lines) * band);
        const total = share.reduce((a, b) => a + b, 0);
        let left = mine;
        share.forEach((middle, i) => {
          const part = middle / across;
          const last = i === lines - 1;
          const want = last ? left.length : Math.ceil((mine.length * middle) / total);
          const spots = spread(
            Math.min(want, left.length),
            [cx, cy, part * outX, part * outY],
            line,
            free(line / 2),
          );
          spots.forEach(([x, y], j) => {
            const page = left[j];
            if (page) placed.push({ ...page, x, y });
          });
          left = left.slice(spots.length);
        });
        if (left.length) missing ??= k;
      });
      return { rings, placed, missing, end: at };
    };
    for (let round = 0; round < 60; round++) {
      const { missing, end } = run(0);
      if (end > across && !force) return undefined;
      if (missing === undefined || end > across) break;
      needs[missing] = (needs[missing] ?? 1) + 1;
    }
    const first = run(0);
    const done = run(Math.max(0, (across - first.end) / RINGS.length));
    if (done.missing !== undefined && !force) return undefined;
    return {
      rings: done.rings,
      pages: done.placed,
      agents: [
        {
          id: agent.id,
          x: cx,
          y: cy,
          r: face,
          label,
          labelX: cx,
          labelY: top + size,
          labelBox,
        },
      ],
    };
  };
  for (let scale = 1; scale > 0.15; scale -= 0.08) {
    const found = place(scale, false);
    if (found) return found;
  }
  return place(0.15, true) as MapLayout;
}
