// Which words of one text are also in another, in the same order (bead
// mastra-chat-kit-m7r.10). No UI.

/** Words, the spaces between them and their punctuation, which join back to the text. */
export const wordsOf = (text: string): string[] =>
  text.split(/(\s+|[.,;:!?()[\]"“”*#])/).filter(Boolean);

/** Above this many pairs of words to compare, the texts count as different in between. */
const MOST_PAIRS = 4_000_000;

/** For each word of `a`, the place of the same word in `b`, or -1 when it isn't there. */
export function matchWords(a: string[], b: string[]): number[] {
  const match = Array<number>(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) match[start] = start++;
  let [endA, endB] = [a.length, b.length];
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) match[--endA] = --endB;

  const [rows, columns] = [endA - start, endB - start];
  if (!rows || !columns || rows * columns > MOST_PAIRS) return match;
  // The longest common part of what follows each pair, from the end back.
  const width = columns + 1;
  const longest = new Uint32Array((rows + 1) * width);
  const at = (i: number, j: number) => longest[i * width + j] ?? 0;
  for (let i = rows - 1; i >= 0; i--) {
    // A word in common says more than a space in common.
    const weight = a[start + i]?.trim() ? 2 : 1;
    for (let j = columns - 1; j >= 0; j--) {
      longest[i * width + j] =
        a[start + i] === b[start + j]
          ? at(i + 1, j + 1) + weight
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  for (let i = 0, j = 0; i < rows && j < columns; ) {
    if (a[start + i] === b[start + j]) {
      match[start + i++] = start + j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) i++;
    else j++;
  }
  return match;
}

export type Part = { text: string; changed: boolean };

/** `text` in parts, with the words that `other` doesn't have marked as changed. */
export function changedParts(text: string, other: string): Part[] {
  const words = wordsOf(text);
  const match = matchWords(words, wordsOf(other));
  const parts: Part[] = [];
  words.forEach((word, i) => {
    const last = parts.at(-1);
    // A space between two changed words belongs to them; other spaces are never marked.
    const space = !word.trim();
    const changed = space
      ? Boolean(last?.changed) && i + 1 < words.length && match[i + 1] === -1
      : match[i] === -1;
    if (last && last.changed === changed) last.text += word;
    else parts.push({ text: word, changed });
  });
  return parts;
}
