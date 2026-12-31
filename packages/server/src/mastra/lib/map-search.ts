/**
 * # The map's search (bead mastra-chat-kit-m7r.16)
 *
 * The pages with the words a person typed, and apart from them the ones that are only near in
 * meaning. The agents' search blends the two and always answers with its nearest pages, also
 * when none is about the question.
 *
 * Checked against @mastra/core 1.91: the storage's `searchPages` finds words only, as parts of
 * a name, description, text or note, and a page with one of the words is enough
 * (storage/domains/knowledge/pages.d.ts). `Knowledge.searchPages` adds meaning when there is an
 * embedder. Both filter by the read scope.
 */

import type { Knowledge } from '@mastra/core/knowledge';
import type { Reader } from './knowledge-index';
import type { MapFound, MapPage } from './map-types';

/** The most pages and notes looked through for the words: @mastra/pg answers no more. */
const MAX_WITH_WORDS = 100;
/** How many pages near in meaning are asked for, and how many are named. */
const NEAREST = 20;
const MAX_RELATED = 8;

/** The words of a question, without the punctuation around them. */
export const wordsOf = (question: string): string[] => [
  ...new Set(
    question
      .toLowerCase()
      .split(/\s+/)
      .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
      .filter(Boolean),
  ),
];

/** A text as it is read: a link to a page is its label or the end of its path, not its code. */
const shown = (text = '') =>
  text.replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_, ref: string, label?: string) =>
    (label?.trim() || ref.replace(/^.*[#/](?=.)/, '')).trim(),
  );

export async function searchMap(
  question: string,
  { storage, read }: Pick<Reader, 'storage' | 'read'>,
  knowledge: Pick<Knowledge, 'searchPages'>,
  /** Every page of the map, the most read first. */
  pages: MapPage[],
): Promise<MapFound> {
  const words = wordsOf(question);
  if (!words.length) return { matches: [], related: [] };
  const query = words.join(' ');
  const [withWords, nearest] = await Promise.all([
    storage.searchPages({ query, read, limit: MAX_WITH_WORDS }),
    knowledge.searchPages({ query: question, read, limit: NEAREST }),
  ]);

  // One word can be in a page's text and the other in a note on it.
  const texts = new Map<string, string[]>();
  for (const hit of withWords) {
    const { id, name, description = '', body } = hit.page;
    const text = texts.get(id) ?? [name, description, shown(body)];
    if (hit.type === 'note') text.push(shown(hit.note.text));
    texts.set(id, text);
  }
  const hasAll = (parts: string[]) => {
    const text = parts.join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const matching = pages.filter((p) => hasAll(texts.get(p.id) ?? []));
  const named = matching.filter((p) => hasAll([p.name]));
  const matches = [...new Set([...named, ...matching])];

  const views = new Map(pages.map((p) => [p.id, p]));
  for (const { id } of matches) views.delete(id);
  const related = new Set(
    nearest.flatMap(({ page }) => (page.body?.trim() ? (views.get(page.id) ?? []) : [])),
  );
  const brief = ({ id, name }: MapPage) => ({ id, name });
  return {
    matches: matches.map(brief),
    related: [...related].slice(0, MAX_RELATED).map(brief),
    ...(withWords.length === MAX_WITH_WORDS ? { more: true as const } : {}),
  };
}
