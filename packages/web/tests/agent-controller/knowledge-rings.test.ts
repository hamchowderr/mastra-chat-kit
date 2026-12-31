import { describe, expect, it } from 'vitest';
import { layoutRings, RINGS, ringOf } from '@/lib/agent-controller/knowledge-rings';

// One agent's pages by when it read them (bead mastra-chat-kit-m7r.15).

const HOUR = 3_600_000;
const SIZES = [
  { width: 1128, height: 610, count: 40, small: false },
  { width: 560, height: 430, count: 28, small: false },
  { width: 640, height: 360, count: 28, small: false },
  { width: 358, height: 500, count: 20, small: true },
  { width: 288, height: 500, count: 20, small: true },
];
/** Which ring each page is on: all on one, or spread over all four. */
const SPREADS: [string, (i: number) => number][] = [
  ['all in the last day', () => 0],
  ['all longer ago', () => 3],
  ['spread', (i) => i % 4],
  ['two in the last day', (i) => (i < 2 ? 0 : 2)],
];

describe('ringOf', () => {
  it('puts a read on the ring of its age', () => {
    const now = 100 * 24 * HOUR;
    const ages = [0, 23, 25, 24 * 7 - 1, 24 * 7 + 1, 24 * 14 + 1, 24 * 90];
    expect(ages.map((h) => ringOf(now - h * HOUR, now))).toEqual([0, 0, 1, 1, 2, 3, 3]);
  });
});

describe('layoutRings', () => {
  describe.each(SIZES)('$width by $height', ({ width, height, count, small }) => {
    it.each(SPREADS)('has every page on its ring, and covers nothing: %s', (_, ring) => {
      const pages = Array.from({ length: count }, (_, i) => ({
        id: `p${i}`,
        r: 8 + ((i * 7) % 18),
        ring: ring(i),
      }));
      const layout = layoutRings(width, height, { id: 'a', name: 'Researcher' }, pages, small);
      const [agent] = layout.agents;
      const rings = layout.rings ?? [];
      expect(rings.map((r) => r.name)).toEqual(RINGS.map((r) => r.name));
      expect(layout.pages).toHaveLength(count);
      layout.pages.forEach((a, i) => {
        expect(a.r).toBeGreaterThanOrEqual(4);
        expect(a.x - a.r).toBeGreaterThanOrEqual(0);
        expect(a.x + a.r).toBeLessThanOrEqual(width);
        expect(a.y - a.r).toBeGreaterThanOrEqual(0);
        expect(a.y + a.r).toBeLessThanOrEqual(height);
        for (const b of layout.pages.slice(i + 1)) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.r + b.r);
        }
        expect(Math.hypot(a.x - width / 2, a.y - height / 2)).toBeGreaterThan(
          a.r + (agent?.r ?? 0),
        );
        for (const box of [...rings.map((r) => r.box), agent?.labelBox]) {
          if (!box) continue;
          const dx = a.x - Math.min(box.right, Math.max(box.left, a.x));
          const dy = a.y - Math.min(box.bottom, Math.max(box.top, a.y));
          expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(a.r);
        }
        // Inside its own ring, and outside the one before it.
        const k = pages.find((p) => p.id === a.id)?.ring ?? 0;
        const far = (r: { rx: number; ry: number } | undefined) =>
          r ? Math.hypot((a.x - width / 2) / r.rx, (a.y - height / 2) / r.ry) : 0;
        expect(far(rings[k])).toBeLessThan(1);
        if (k) expect(far(rings[k - 1])).toBeGreaterThan(1);
      });
    });
  });
});
