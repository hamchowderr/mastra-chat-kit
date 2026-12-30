// Who wrote a knowledge page, which pages a filter leaves, and links inside a page's text
// (bead mastra-chat-kit-m7r.5). No UI.

import type { MapPage } from './use-knowledge-map';

/** Who made a change: an agent by its id, a person, or a folder the page came from. */
export type Writer = { kind: 'agent'; id: string } | { kind: 'person' | 'source' };

/** Mastra writes authors as `agent:<id>`, `user:<id>`, `sync:<source>` or `host`. */
export function writerOf(author: string): Writer {
  if (author.startsWith('agent:')) return { kind: 'agent', id: author.slice('agent:'.length) };
  return { kind: author.startsWith('user:') ? 'person' : 'source' };
}

export type PageFilters = {
  /** Who wrote the page last. A page copied from a folder counts as a person's. */
  writtenBy: 'all' | 'agents' | 'people';
  /** Opened by the agent in the middle, or changed, in the last this many days. */
  days?: number;
};

const DAY = 24 * 3_600_000;

export function matches(
  page: MapPage,
  agentId: string,
  now: number,
  { writtenBy, days }: PageFilters,
): boolean {
  if (writtenBy !== 'all') {
    const byAgent = writerOf(page.updatedBy).kind === 'agent';
    if (byAgent !== (writtenBy === 'agents')) return false;
  }
  if (days === undefined) return true;
  return Math.max(page.updatedAt, page.opens[agentId]?.last ?? 0) >= now - days * DAY;
}

/** The href a link to a page gets inside a page's text. */
const HREF = '#page=';

export function pageIdOf(href: string | null | undefined): string | undefined {
  return href?.startsWith(HREF) ? decodeURIComponent(href.slice(HREF.length)) : undefined;
}

/**
 * A page's text with Mastra's page links (`[[scope#path]]`, `[[scope#path|label]]`) as
 * markdown links to the pages on the map. One to a page that is not there stays as plain
 * text, and code is left alone.
 */
export function withPageLinks(text: string, pages: MapPage[], from?: MapPage): string {
  const find = (ref: string) => {
    const path = ref.slice(ref.indexOf('#') + 1).replace(/@[^@/]*$/, '');
    const found = pages.filter((p) => p.path === path || p.name === ref);
    // The same path can be in more than one scope: the page's own comes first.
    return found.find((p) => p.test === from?.test && p.own === from?.own) ?? found[0];
  };
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/\[\[((?:\\\||[^\]|])+)(?:\|([^\]]*))?\]\]/g, (_, raw: string, label) => {
            const ref = raw.replaceAll('\\|', '|').trim();
            const page = find(ref);
            const name = (label?.trim() || page?.name || ref).replace(/[[\]]/g, '\\$&');
            return page ? `[${name}](${HREF}${encodeURIComponent(page.id)})` : name;
          }),
    )
    .join('');
}
