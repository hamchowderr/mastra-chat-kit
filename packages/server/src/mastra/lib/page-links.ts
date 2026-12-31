import type { KnowledgeReadScope, KnowledgeStorage } from '@mastra/core/knowledge';
import type { MapLink } from './map-types';

/**
 * Every link out of, or into, some pages (bead mastra-chat-kit-m7r.12).
 *
 * Checked against @mastra/core 1.91 (storage/domains/knowledge/pages.d.ts): `listPageLinks`
 * answers at most 10,000 links and has no cursor, so an answer that is full may miss some. A
 * page's text has at most 1,000 links (MAX_KNOWLEDGE_PAGE_BODY_LINKS); its notes have no limit,
 * and `listNotes` does have a cursor and each note's mentions.
 */

/** How many page ids go into one query. */
export const IDS_PER_QUERY = 500;
/** Mastra's most for one listPageLinks, and one listNotes call. */
export const MAX_LINKS_PER_QUERY = 10_000;
const NOTES_PER_QUERY = 100;

export function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

export type LinkReader = {
  storage: Pick<KnowledgeStorage, 'listPageLinks' | 'listNotes'>;
  read: KnowledgeReadScope;
  /** Whether this user may read the page. */
  readable: (pageId: string) => boolean;
  /** The most links one query answers. */
  limit?: number;
};

async function query(
  { storage, read, limit = MAX_LINKS_PER_QUERY }: LinkReader,
  pageIds: string[],
  direction: 'in' | 'out',
  kinds?: MapLink['kind'][],
): Promise<{ links: MapLink[]; full: boolean }> {
  const edges = await storage.listPageLinks({
    pageIds,
    read,
    direction,
    limit,
    ...(kinds ? { kinds } : {}),
  });
  return {
    links: edges.map((e) => ({ from: e.fromPageId, to: e.toPageId, kind: e.kind })),
    full: edges.length >= limit,
  };
}

/** Every link out of these pages, in their texts and in the notes on them. */
export async function linksOut(reader: LinkReader, pageIds: string[]): Promise<MapLink[]> {
  if (pageIds.length === 0) return [];
  if (pageIds.length > IDS_PER_QUERY) {
    const parts = chunks(pageIds, IDS_PER_QUERY).map((ids) => linksOut(reader, ids));
    return (await Promise.all(parts)).flat();
  }
  const { links, full } = await query(reader, pageIds, 'out');
  if (!full) return links;
  if (pageIds.length > 1) {
    const half = Math.ceil(pageIds.length / 2);
    return [
      ...(await linksOut(reader, pageIds.slice(0, half))),
      ...(await linksOut(reader, pageIds.slice(half))),
    ];
  }

  const [from = ''] = pageIds;
  const inText = await query(reader, pageIds, 'out', ['body']);
  const mentioned = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await reader.storage.listNotes({
      pageId: from,
      read: reader.read,
      limit: NOTES_PER_QUERY,
      ...(cursor ? { cursor } : {}),
    });
    for (const note of page.notes) for (const id of note.mentions) mentioned.add(id);
    cursor = page.nextCursor;
  } while (cursor);
  mentioned.delete(from);
  const inNotes = [...mentioned].filter(reader.readable);
  return [...inText.links, ...inNotes.map((to) => ({ from, to, kind: 'note' as const }))];
}

/** Every link into these pages, or undefined when there are more than a query can tell. */
export async function linksIn(
  reader: LinkReader,
  pageIds: string[],
): Promise<MapLink[] | undefined> {
  if (pageIds.length === 0) return [];
  if (pageIds.length <= IDS_PER_QUERY) {
    const { links, full } = await query(reader, pageIds, 'in');
    if (!full) return links;
    if (pageIds.length === 1) return undefined;
  }
  const half = Math.ceil(pageIds.length / 2);
  const parts = await Promise.all([
    linksIn(reader, pageIds.slice(0, half)),
    linksIn(reader, pageIds.slice(half)),
  ]);
  return parts.every((p) => p !== undefined) ? parts.flat() : undefined;
}
