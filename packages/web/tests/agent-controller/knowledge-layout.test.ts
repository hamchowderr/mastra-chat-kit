import { describe, expect, it } from 'vitest';
import {
  type LayoutAgent,
  type LayoutPage,
  layoutMap,
  seatOrder,
} from '@/lib/agent-controller/knowledge-layout';
import { LIMITS } from '@/lib/agent-controller/knowledge-view';

// Where agents and pages go on the one map (bead mastra-chat-kit-m7r.13).

/** The same numbers each time, from 0 to 1. */
function numbers(seed: number) {
  let x = seed + 1;
  return () => {
    x = (x * 48271) % 2147483647;
    return x / 2147483647;
  };
}

function madeUp(agentCount: number, pageCount: number, seed: number) {
  const next = numbers(seed);
  const agents: LayoutAgent[] = Array.from({ length: agentCount }, (_, i) => ({
    id: `a${i}`,
    name: ['Chat', 'Research', 'Order Reviewer', 'Data'][i % 4] ?? '',
  }));
  const pages: LayoutPage[] = Array.from({ length: pageCount }, (_, i) => {
    const reads: Record<string, number> = {};
    // About one page in seven is read by nobody.
    const readers = next() < 0.14 ? 0 : 1 + Math.floor(next() * 3.4);
    for (let k = 0; k < readers; k++) {
      reads[`a${Math.floor(next() * agentCount)}`] = 1 + Math.floor(next() ** 2 * 60);
    }
    return { id: `p${i}`, reads, others: 0 };
  });
  return { agents, pages };
}

const SIZES = [
  // A laptop (1440 by 800) and a large screen, with a page open and with none.
  { width: 1128, height: 610, small: false },
  { width: 728, height: 610, small: false },
  { width: 1608, height: 890, small: false },
  { width: 1208, height: 890, small: false },
  // A phone.
  { width: 288, height: 500, small: true },
  { width: 358, height: 560, small: true },
];

describe('layoutMap', () => {
  it.each(SIZES)('keeps pages, agents and their names apart at $width by $height', (size) => {
    const { width, height, small } = size;
    const most = small ? LIMITS.small : LIMITS.large;
    for (const [agentCount, pageCount, topics] of [
      [1, 5],
      [2, 12],
      [6, most.pages],
      [most.agents, most.pages],
      // Topics, larger than pages.
      [6, most.topics, 'topics'],
      [most.agents, most.topics, 'topics'],
    ] as const) {
      for (let seed = 0; seed < 4; seed++) {
        const { agents, pages: made } = madeUp(agentCount, pageCount, seed);
        const pages = topics
          ? made.map((p, i) => ({
              ...p,
              topic: { r: (small ? 0.62 : 1) * (27 + 25 / Math.sqrt(1 + i)), name: 'Suppliers' },
            }))
          : made;
        const map = layoutMap(width, height, agents, pages, small);
        const what = `${agentCount} agents, ${pageCount} ${topics ?? 'pages'}, ${seed}`;
        expect(map.pages, what).toHaveLength(pageCount);
        map.agents.forEach((a, i) => {
          expect(a.x - a.r, what).toBeGreaterThanOrEqual(0);
          expect(a.x + a.r, what).toBeLessThanOrEqual(width);
          expect(a.y - a.r, what).toBeGreaterThanOrEqual(0);
          expect(a.labelBox.bottom, what).toBeLessThanOrEqual(height);
          for (const b of map.agents.slice(i + 1)) {
            expect(Math.hypot(a.x - b.x, a.y - b.y), what).toBeGreaterThan(a.r + b.r);
          }
        });
        map.pages.forEach((p, i) => {
          // A topic's number has to fit in it.
          expect(p.r, what).toBeGreaterThanOrEqual(topics ? 12 : 3);
          expect(p.x - p.r, what).toBeGreaterThanOrEqual(0);
          expect(p.x + p.r, what).toBeLessThanOrEqual(width);
          expect(p.y - p.r, what).toBeGreaterThanOrEqual(0);
          expect(p.y + p.r, what).toBeLessThanOrEqual(height);
          for (const q of map.pages.slice(i + 1)) {
            expect(Math.hypot(p.x - q.x, p.y - q.y), what).toBeGreaterThan(p.r + q.r);
          }
          for (const { x, y, r, labelBox: box } of map.agents) {
            expect(Math.hypot(p.x - x, p.y - y), what).toBeGreaterThan(p.r + r);
            const dx = p.x - Math.min(box.right, Math.max(box.left, p.x));
            const dy = p.y - Math.min(box.bottom, Math.max(box.top, p.y));
            expect(Math.hypot(dx, dy), what).toBeGreaterThanOrEqual(p.r);
          }
        });
      }
    }
  });

  it('puts a page nearest the agent that reads it most, larger when it is read more', () => {
    const agents = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id }));
    const pages: LayoutPage[] = [
      { id: 'mostly a', reads: { a: 30, c: 1 }, others: 0 },
      { id: 'mostly c', reads: { a: 1, c: 6 }, others: 0 },
      { id: 'nobody', reads: {}, others: 0 },
      { id: 'elsewhere', reads: {}, others: 4 },
    ];
    const map = layoutMap(1100, 600, agents, pages);
    const at = (id: string) => map.pages.find((p) => p.id === id) ?? { x: 0, y: 0, r: 0 };
    const nearest = (id: string) =>
      [...map.agents].sort(
        (m, n) =>
          Math.hypot(m.x - at(id).x, m.y - at(id).y) - Math.hypot(n.x - at(id).x, n.y - at(id).y),
      )[0]?.id;
    expect(nearest('mostly a')).toBe('a');
    expect(nearest('mostly c')).toBe('c');
    expect(at('mostly a').r).toBeGreaterThan(at('mostly c').r);
    // Pages nobody reads lie below everything else.
    expect(map.shelf?.text).toBe('Nobody reads these');
    expect(at('nobody').y).toBeGreaterThan(Math.max(...map.agents.map((a) => a.labelBox.bottom)));
    expect(at('elsewhere').y).toBeLessThan(at('nobody').y);
  });

  it('gives the same places for the same pages in another order', () => {
    const { agents, pages } = madeUp(6, 40, 1);
    const places = (list: LayoutPage[]) =>
      new Map(layoutMap(1100, 600, agents, list).pages.map((p) => [p.id, [p.x, p.y]]));
    const [one, other] = [places(pages), places([...pages].reverse())];
    for (const { id, reads } of pages) {
      if (Object.keys(reads).length) expect(one.get(id)).toEqual(other.get(id));
    }
  });
});

describe('seatOrder', () => {
  it('stands agents that share pages next to each other', () => {
    const pages: Pick<LayoutPage, 'reads'>[] = [
      { reads: { a: 5, d: 5 } },
      { reads: { d: 2, b: 2 } },
      { reads: { c: 9 } },
    ];
    expect(seatOrder(['a', 'b', 'c', 'd'], pages)).toEqual(['a', 'd', 'b', 'c']);
    expect(seatOrder([], pages)).toEqual([]);
  });

  it('spreads agents that have read nothing between the others', () => {
    const pages = [{ reads: { a: 5, b: 5, c: 1 } }];
    expect(seatOrder(['x', 'a', 'b', 'y', 'c'], pages)).toEqual(['a', 'b', 'x', 'c', 'y']);
    expect(seatOrder(['x', 'a', 'y'], pages)).toEqual(['a', 'x', 'y']);
    expect(seatOrder(['x', 'y'], pages)).toEqual(['x', 'y']);
  });
});
