// Which page names fit on a drawing of the knowledge map, and where (bead
// mastra-chat-kit-m7r.9). A name never covers a mark or another name: one without room is
// left out, and shows when its page is pointed at. Plain numbers, no UI.

/** A round mark in a drawing. */
export type Placed = { x: number; y: number; r: number };
export type Box = { left: number; top: number; right: number; bottom: number };

export type PlacedName = {
  id: string;
  text: string;
  x: number;
  /** The text's baseline. */
  y: number;
  anchor: 'start' | 'middle' | 'end';
};

/** Half a line of 14px text. */
const HALF = 9;
/** Longer names are cut. */
export const LONGEST = 24;
/** Free space between two names on one line. */
const BETWEEN = 8;

export const short = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Rather too wide than too narrow: the drawing has no font to measure. */
export function widthOf(text: string): number {
  let width = 0;
  for (const letter of text) {
    if (letter > '\u02ff' && letter !== '…') width += 15;
    else if (/[A-ZmwMW@%&…]/.test(letter)) width += 11;
    else if (/[ iljtfrI.,:;'|()[\]]/.test(letter)) width += 5.2;
    else width += 8;
  }
  return width;
}

const cover = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** Whether a name touches a mark, or comes closer to it than 2. */
const onMark = (box: Box, { x, y, r }: Placed) =>
  Math.hypot(
    x - Math.min(box.right, Math.max(box.left, x)),
    y - Math.min(box.bottom, Math.max(box.top, y)),
  ) <
  r + 2;

/**
 * Names for `named`, given in order: the first ones get room first. Every mark in `marks`
 * and every box in `reserved` stays free, and `fits` says whether a name is still on the
 * drawing. A name goes beside its mark first, or with `below` under it.
 */
export function placeNames(
  named: (Placed & { id: string; name: string; below?: boolean })[],
  marks: Placed[],
  reserved: Box[],
  fits: (box: Box) => boolean,
): PlacedName[] {
  const taken = [...reserved];
  const names: PlacedName[] = [];
  for (const { id, name, x, y, r, below } of named) {
    const text = short(name, LONGEST);
    const width = widthOf(text);
    const gap = r + 6;
    const near = gap * 0.75;
    const spots: [number, number, PlacedName['anchor']][] = [
      [x + gap, y, 'start'],
      [x - gap, y, 'end'],
      [x, y + gap + 6, 'middle'],
      [x, y - gap - 6, 'middle'],
      [x + near, y - near - 6, 'start'],
      [x + near, y + near + 6, 'start'],
      [x - near, y - near - 6, 'end'],
      [x - near, y + near + 6, 'end'],
    ];
    if (below) spots.unshift(...spots.splice(2, 2));
    for (const [at, middle, anchor] of spots) {
      const left = anchor === 'start' ? at : anchor === 'end' ? at - width : at - width / 2;
      const box = { left, right: left + width, top: middle - HALF, bottom: middle + HALF };
      if (!fits(box) || taken.some((other) => cover(box, other))) continue;
      if (marks.some((mark) => onMark(box, mark))) continue;
      taken.push({ ...box, left: left - BETWEEN, right: box.right + BETWEEN });
      names.push({ id, text, x: at, y: middle + 5, anchor });
      break;
    }
  }
  return names;
}
