import { describe, expect, it } from 'vitest';
import { type Box, placeNames, short, widthOf } from '@/lib/agent-controller/knowledge-names';

// Which page names fit on the map (bead mastra-chat-kit-m7r.9).

const at = (id: string, x: number, y: number, r = 10) => ({ id, name: `Page ${id}`, x, y, r });
const anywhere = () => true;

/** The space a name takes. */
const boxOf = ({ text, x, y, anchor }: ReturnType<typeof placeNames>[number]): Box => {
  const width = widthOf(text);
  const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
  return { left, right: left + width, top: y - 14, bottom: y + 4 };
};

describe('placeNames', () => {
  it('writes a name to the right of its mark when there is room', () => {
    expect(placeNames([at('a', 0, 0)], [], [], anywhere)).toEqual([
      { id: 'a', text: 'Page a', x: 16, y: 5, anchor: 'start' },
    ]);
  });

  it('covers no mark, no other name and no reserved box, however full it is', () => {
    const marks = Array.from({ length: 90 }, (_, i) =>
      at(String(i), ((i * 47) % 500) - 250, ((i * 83) % 400) - 200, 6 + (i % 5) * 3),
    );
    const reserved = [{ left: -40, right: 40, top: -40, bottom: 40 }];
    const names = placeNames(marks, marks, reserved, anywhere);
    expect(names.length).toBeGreaterThan(10);
    expect(names.length).toBeLessThan(marks.length);
    const boxes = names.map(boxOf);
    boxes.forEach((a, i) => {
      for (const b of [...boxes.slice(i + 1), ...reserved]) {
        const apart =
          a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
        expect(apart).toBe(true);
      }
      for (const { x, y, r } of marks) {
        const dx = x - Math.min(a.right, Math.max(a.left, x));
        const dy = y - Math.min(a.bottom, Math.max(a.top, y));
        expect(Math.hypot(dx, dy)).toBeGreaterThan(r);
      }
    });
  });

  it('gives the first ones room first, and leaves out a name that does not fit', () => {
    const [a, b] = [at('a', 0, 0), at('b', 0, 22)];
    const right = ({ left }: Box) => left > 0;
    const wall = [{ left: 0, right: 200, top: 24, bottom: 200 }];
    expect(placeNames([a, b], [a, b], wall, right).map((n) => n.id)).toEqual(['a']);
    expect(placeNames([a], [a], [], () => false)).toEqual([]);
  });

  it('shortens a long name, and leaves more room for wide letters', () => {
    expect(short('A name that goes on and on', 12)).toBe('A name that…');
    expect(widthOf('知識')).toBeGreaterThan(widthOf('ab'));
  });
});
