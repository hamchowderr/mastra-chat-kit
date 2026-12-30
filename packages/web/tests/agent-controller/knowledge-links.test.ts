import { describe, expect, it } from 'vitest';
import { linksAround, mostLinked } from '@/lib/agent-controller/knowledge-links';
import type { MapLink, MapPage } from '@/lib/agent-controller/use-knowledge-map';

const page = (id: string): MapPage => ({
  id,
  name: id,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'agent:chat',
  notes: 0,
  opens: {},
});
const link = (from: string, to: string): MapLink => ({ from, to, kind: 'body' });
const steps = (pages: MapPage[], links: MapLink[], middle: string) =>
  Object.fromEntries(
    linksAround(pages, links, middle, 'chat').marks.map((m) => [m.page.id, m.step]),
  );

// a → b → c → d, and e alone.
const PAGES = ['a', 'b', 'c', 'd', 'e'].map(page);
const CHAIN = [link('a', 'b'), link('b', 'c'), link('c', 'd')];

describe('linksAround', () => {
  it('shows only pages within two steps, whichever way the links go', () => {
    expect(steps(PAGES, CHAIN, 'a')).toEqual({ a: 0, b: 1, c: 2 });
    expect(steps(PAGES, CHAIN, 'd')).toEqual({ d: 0, c: 1, b: 2 });
    expect(steps(PAGES, CHAIN, 'e')).toEqual({ e: 0 });
  });

  it('puts the page in the middle, and draws one line per pair', () => {
    const { marks, lines } = linksAround(PAGES, [...CHAIN, link('b', 'a')], 'b', 'chat');
    expect(marks[0]).toMatchObject({ page: { id: 'b' }, x: 0, y: 0 });
    expect(lines.map(({ a, b }) => `${a.page.id}${b.page.id}`).sort()).toEqual(['ba', 'bc', 'cd']);
  });

  it('leaves out links to pages that are not shown, and does not reach past them', () => {
    const shown = PAGES.filter((p) => p.id !== 'b');
    expect(steps(shown, CHAIN, 'a')).toEqual({ a: 0 });
    expect(linksAround(shown, CHAIN, 'b', 'chat').marks).toEqual([]);
  });

  it('puts an outer page near the page it is linked with, with no two overlapping', () => {
    const inner = Array.from({ length: 8 }, (_, i) => page(`i${i}`));
    const outer = Array.from({ length: 40 }, (_, i) => page(`o${i}`));
    const { marks } = linksAround(
      [page('m'), ...inner, ...outer],
      [...inner.map((p) => link('m', p.id)), ...outer.map((p, i) => link(p.id, `i${i % 8}`))],
      'm',
      'chat',
    );
    expect(marks).toHaveLength(49);
    marks.forEach((a, i) => {
      for (const b of marks.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
    });
    const at = new Map(marks.map((m) => [m.page.id, m]));
    outer.forEach((p, i) => {
      const [o, n] = [at.get(p.id), at.get(`i${i % 8}`)];
      // Within a quarter turn of its neighbor.
      expect(((o?.x ?? 0) * (n?.x ?? 0)) / 4 + ((o?.y ?? 0) * (n?.y ?? 0)) / 4).toBeGreaterThan(0);
    });
  });

  it('starts from the page with the most links', () => {
    expect(mostLinked(PAGES, CHAIN)).toBe('b');
    expect(mostLinked([], [])).toBeUndefined();
  });
});
