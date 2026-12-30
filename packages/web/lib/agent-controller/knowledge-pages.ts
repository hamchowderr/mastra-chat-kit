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

/** A page link in a page's text: `[[scope#path]]` or `[[scope#path|label]]`. */
export type TextLink = { code: string; name: string; page: MapPage | undefined };

/**
 * A page's text with each of Mastra's page links replaced. Code is left alone. `replace`
 * also gets where in `text` the link starts.
 */
export function replaceLinks(
  text: string,
  pages: MapPage[],
  from: MapPage | undefined,
  replace: (link: TextLink, at: number) => string,
): string {
  const find = (ref: string) => {
    const path = ref.slice(ref.indexOf('#') + 1).replace(/@[^@/]*$/, '');
    const found = pages.filter((p) => p.path === path || p.name === ref);
    // The same path can be in more than one scope: the page's own comes first.
    return found.find((p) => p.test === from?.test && p.own === from?.own) ?? found[0];
  };
  let start = 0;
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) => {
      const before = start;
      start += part.length;
      if (i % 2) return part;
      return part.replace(
        /\[\[((?:\\\||[^\]|])+)(?:\|([^\]]*))?\]\]/g,
        (code: string, raw: string, label: string | undefined, at: number) => {
          const ref = raw.replaceAll('\\|', '|').trim();
          const page = find(ref);
          // A page that is gone is named by the end of its path.
          const name = label?.trim() || page?.name || ref.replace(/^.*[#/](?=.)/, '');
          return replace({ code, name, page }, before + at);
        },
      );
    })
    .join('');
}

/**
 * A page's text with its page links as markdown links to the pages on the map. One to a page
 * that is not there stays as plain text.
 */
export const withPageLinks = (text: string, pages: MapPage[], from?: MapPage): string =>
  replaceLinks(text, pages, from, ({ name: plain, page }) => {
    const name = plain.replace(/[[\]]/g, '\\$&');
    return page ? `[${name}](${HREF}${encodeURIComponent(page.id)})` : name;
  });
