// Where everything goes on the knowledge map (beads mastra-chat-kit-m7r.13 and .14): the agents stand
// around it, and each page sits nearest the agents that read it most. Plain numbers in
// pixels from the top left, no UI: a component draws them.

import { type Box, LONGEST, type Placed, short, widthOf } from './knowledge-names';

export type LayoutAgent = {
  id: string;
  name: string;
  /** How many agents a group has: written after its name. */
  count?: number;
};
export type LayoutPage = {
  id: string;
  /** Reads by the agents around the map, by agent id. */
  reads: Record<string, number>;
  /** Reads by agents that are not around the map. */
  others: number;
  /** A topic: its size, which reads don't say, and its name, which always needs room below. */
  topic?: { r: number; name: string };
};

export type PlacedAgent = Placed & {
  id: string;
  /** Its name as drawn, centered on `labelX`, and the space it takes. */
  label: string;
  labelX: number;
  labelY: number;
  labelBox: Box;
};
/** One of the rings pages lie on by time. */
export type Ring = {
  name: string;
  rx: number;
  ry: number;
  /** Where its name is written, centered. */
  y: number;
  box: Box;
};
export type MapLayout = {
  agents: PlacedAgent[];
  pages: (Placed & { id: string })[];
  /** Where "Nobody reads these" is written, when there are such pages. */
  shelf?: { x: number; y: number; text: string; box: Box };
  /** Around the middle, when one agent's pages lie by time (knowledge-rings.ts). */
  rings?: Ring[];
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const clamp = (value: number, least: number, most: number) =>
  Math.max(least, Math.min(most, value));

/**
 * The agents in the order they stand in: each next to the one it shares the most pages with,
 * so shared pages have a short way. The first one keeps the first place. Agents that have read
 * nothing stand spread between the others, so the pages get the whole map.
 */
export function seatOrder(agentIds: string[], pages: Pick<LayoutPage, 'reads'>[]): string[] {
  const shared = (a: string, b: string) =>
    sum(
      pages.map(({ reads }) => {
        const both = Math.min(reads[a] ?? 0, reads[b] ?? 0);
        return both ? both / sum(Object.values(reads)) : 0;
      }),
    );
  const reading = agentIds.filter((id) => pages.some(({ reads }) => reads[id]));
  const [first, ...rest] = reading;
  if (first === undefined) return agentIds;
  const order = [first];
  while (rest.length) {
    const last = order.at(-1) ?? first;
    const scores = rest.map((id) => shared(last, id));
    order.push(...rest.splice(scores.indexOf(Math.max(...scores)), 1));
  }
  const idle = agentIds.filter((id) => !reading.includes(id));
  idle.forEach((id, i) => {
    order.splice(Math.max(1, Math.round(((i + 1) * reading.length) / idle.length)) + i, 0, id);
  });
  return order;
}

/** A page's size, from how often it was read. */
export const sizeOf = (reads: number) => (reads ? 8 + Math.min(17, Math.sqrt(reads) * 2.1) : 8);

/** How far a mark at (x, y) is from a box; 0 inside it. */
const toBox = (x: number, y: number, box: Box) =>
  Math.hypot(x - clamp(x, box.left, box.right), y - clamp(y, box.top, box.bottom));

const SHELF_LINE = 28;
/** Free space left between two marks, and between a mark and an agent. */
const GAP = 3;

/** `agents` in the order they stand in; `small` for a phone. The same input gives the same places. */
export function layoutMap(
  width: number,
  height: number,
  agents: LayoutAgent[],
  pages: LayoutPage[],
  small = false,
): MapLayout {
  const readsOf = (page: LayoutPage) => sum(Object.values(page.reads)) + page.others;
  const isRead = (page: LayoutPage) => page.topic !== undefined || readsOf(page) > 0;
  const read = pages.filter(isRead);
  const unread = pages.filter((p) => !isRead(p));

  // The shelf: pages nobody reads, in one or more lines along the bottom.
  const text = small ? 'Nobody reads' : 'Nobody reads these';
  const shelfFrom = widthOf(text) + 30;
  const perLine = Math.max(1, Math.floor((width - shelfFrom - 10) / 24));
  const lines = Math.ceil(unread.length / perLine);
  const step = Math.min(
    small ? 34 : 170,
    (width - shelfFrom - 10) / Math.min(perLine, unread.length),
  );
  const shelfHeight = lines ? lines * SHELF_LINE + 8 : 0;
  const shelfTop = height - shelfHeight + 8 + SHELF_LINE / 2;
  // A short line stands in the middle.
  const shelfLeft = lines === 1 ? Math.max(8, (width - shelfFrom - step * unread.length) / 2) : 8;

  // The agents, on an ellipse.
  const n = agents.length;
  const face = clamp(Math.min(width, height) * 0.075, small ? 20 : 26, 44) * (n > 8 ? 0.82 : 1);
  const labelSize = small ? 13.5 : 16;
  const cx = width / 2;
  const top = face + 16;
  const bottom = height - shelfHeight - face - 10 - labelSize * 1.6;
  const cy = (top + bottom) / 2;
  const rx = Math.max(0, width / 2 - face - (small ? 12 : 50));
  const ry = Math.max(0, (bottom - top) / 2);
  const seats = agents.map(({ id, name, count }, i): PlacedAgent => {
    // Half a place on for an even number, so none stands at the top with one below it.
    const angle = ((-90 + ((i + (n % 2 ? 0 : 0.5)) * 360) / n) * Math.PI) / 180;
    const [x, y] = n === 1 ? [cx, top] : [cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry];
    const most = small ? 12 : 18;
    const label = count === undefined ? short(name, most) : `${short(name, most + 2)} ${count}`;
    const half = (widthOf(label) * (labelSize / 14) * 1.04) / 2 + 2;
    const labelX = clamp(x, half + 4, Math.max(half + 4, width - half - 4));
    const labelTop = y + face + 7;
    const labelBox = {
      left: labelX - half,
      right: labelX + half,
      top: labelTop,
      bottom: labelTop + labelSize * 1.3,
    };
    return { id, x, y, r: face, label, labelX, labelY: labelTop + labelSize, labelBox };
  });
  const seatOf = new Map(seats.map((s) => [s.id, s]));

  // Each page starts nearest its readers. Then pages push each other apart, and out of the
  // agents' way, while they keep being pulled back.
  const room = Math.sqrt((width * Math.max(1, height - shelfHeight)) / Math.max(1, read.length));
  const scale = Math.min(small ? 0.72 : 1, room / 62);
  const [gapX, gapY] = [Math.min(small ? 8 : 46, room / 3), Math.min(small ? 8 : 17, room / 5)];
  // Marks with a size of their own take at most a fifth of the map, and need a line below
  // them for their name.
  const area = sum(read.map(({ topic }) => Math.PI * (topic?.r ?? 0) ** 2));
  const fit = Math.min(1, Math.sqrt((width * (bottom - top) * 0.2) / Math.max(1, area)));
  const marks = [...read]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((page, i) => {
      const pull = seats.map((s) => Math.sqrt(page.reads[s.id] ?? 0));
      const all = sum(pull) || 1;
      const part = pull.filter(Boolean).length === 1 ? 0.68 : 0.8;
      const to = (at: (s: PlacedAgent) => number, middle: number) =>
        middle + sum(seats.map((s, j) => ((at(s) - middle) * (pull[j] ?? 0)) / all)) * part;
      const [toX, toY] = [to((s) => s.x, cx), to((s) => s.y, cy)];
      const [x, y] = [toX + Math.cos(i * 2.4) * (6 + i), toY + Math.sin(i * 2.4) * (6 + i)];
      const { topic } = page;
      const r = topic ? topic.r * fit : Math.max(5, sizeOf(readsOf(page)) * scale);
      const half = topic ? widthOf(short(topic.name, LONGEST)) / 2 + 3 : 0;
      return { id: page.id, r, half, below: topic ? Math.min(20, room / 7) : 0, toX, toY, x, y };
    });
  const lowest = height - shelfHeight;
  for (let round = 0; round < 380; round++) {
    // The last rounds only separate what still touches, so no mark is squeezed.
    const last = round >= 320;
    const pull = round >= 250 ? 0 : 0.035 * (1 - round / 400);
    for (const m of marks) {
      m.x += (m.toX - m.x) * pull;
      m.y += (m.toY - m.y) * pull;
    }
    marks.forEach((a, i) => {
      for (let j = i + 1; j < marks.length; j++) {
        const b = marks[j] as typeof a;
        if (a.half && b.half && !last && small) {
          // On a phone, topics keep the box of mark and name free, moving the shorter way out of it.
          const overX = Math.max(a.r, a.half) + Math.max(b.r, b.half) + 6 - Math.abs(b.x - a.x);
          const down = b.y + b.below / 2 - a.y - a.below / 2;
          const overY = a.r + b.r + (a.below + b.below) / 2 + 6 - Math.abs(down);
          if (overX <= 0 || overY <= 0) continue;
          if (overX < overY) {
            const by = (b.x < a.x ? -overX : overX) / 2;
            a.x -= by;
            b.x += by;
          } else {
            const by = (down < 0 ? -overY : overY) / 2;
            a.y -= by;
            b.y += by;
          }
          continue;
        }
        const [apartX, apartY] = [
          last ? a.r + b.r + GAP + 1 : Math.max(a.r + b.r + gapX, a.half + b.half),
          a.r + b.r + (last ? GAP + 1 : gapY + Math.max(a.below, b.below)),
        ];
        const dx = (b.x - a.x) / apartX;
        const dy = (b.y - a.y) / apartY;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d >= 1) continue;
        const by = ((1 - d) / d) * 0.5;
        a.x -= dx * apartX * by;
        a.y -= dy * apartY * by;
        b.x += dx * apartX * by;
        b.y += dy * apartY * by;
      }
    });
    for (const m of marks) {
      for (const s of seats) {
        const [dx, dy] = [m.x - s.x, m.y - s.y];
        const d = Math.hypot(dx, dy) || 1;
        const name = !last && m.y < s.y ? m.below : 0;
        const least = s.r + m.r + (last ? GAP + 2 : small ? 10 : 20) + name;
        if (d < least) {
          m.x = s.x + (dx / d) * least;
          m.y = s.y + (dy / d) * least;
        }
        const from = toBox(m.x, m.y, s.labelBox);
        if (from >= m.r + 4) continue;
        const by = Math.min(14, m.r + 8 - from);
        // Off a name to the side, where there is no room below it, and in the last rounds.
        if (last || (m.y > s.y && s.labelBox.bottom + 2 * m.r + 10 > lowest)) {
          m.x += m.x < s.x ? -by : by;
        } else m.y += m.y < s.y ? -4 : by;
      }
      m.x = clamp(m.x, m.r + 6, width - m.r - 6);
      m.y = clamp(m.y, m.r + 6, lowest - m.r - m.below - 6);
    }
  }
  // Where it is too full for that, what still touches gets smaller.
  for (const m of marks) {
    for (const s of seats) {
      m.r = Math.min(m.r, Math.hypot(m.x - s.x, m.y - s.y) - s.r - GAP);
      m.r = Math.min(m.r, toBox(m.x, m.y, s.labelBox) - 1);
    }
    m.r = Math.max(2, m.r);
  }
  marks.forEach((a, i) => {
    for (const b of marks.slice(i + 1)) {
      const over = a.r + b.r + GAP - Math.hypot(a.x - b.x, a.y - b.y);
      if (over <= 0) continue;
      const part = Math.max(0, 1 - over / (a.r + b.r));
      a.r *= part;
      b.r *= part;
    }
  });

  return {
    agents: agents.flatMap(({ id }) => seatOf.get(id) ?? []),
    pages: [
      ...marks.map(({ id, x, y, r }) => ({ id, x, y, r })),
      ...unread.map(({ id }, i) => ({
        id,
        x: shelfLeft + shelfFrom + ((i % perLine) + 0.1) * step + 8,
        y: shelfTop + Math.floor(i / perLine) * SHELF_LINE,
        r: small ? 7 : 8,
      })),
    ],
    ...(lines
      ? {
          shelf: {
            x: shelfLeft,
            y: shelfTop + 5,
            text,
            box: {
              left: shelfLeft,
              right: shelfLeft + widthOf(text),
              top: shelfTop - 10,
              bottom: shelfTop + 10,
            },
          },
        }
      : {}),
  };
}
