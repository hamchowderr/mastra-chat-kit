// A page's text as a person edits it (bead mastra-chat-kit-m7r.10): without the heading that
// repeats the page's name, and with a linked page's name where Mastra keeps the link's code
// (`[[scope#path|label]]`). Both come back when the text is saved. No UI.

import { replaceLinks } from './knowledge-pages';
import { matchWords, wordsOf } from './text-diff';
import type { MapPage } from './use-knowledge-map';

type Editable = {
  /** The heading left out, as it stands in the page. */
  heading: string;
  text: string;
  /** Where the names of linked pages are in `text`, in order. */
  links: { code: string; name: string; at: number }[];
};

export function editableText(body: string, page: MapPage, pages: MapPage[]): Editable {
  const [heading = '', title] = body.match(/^\s*#\s+(.+)\n*/) ?? [];
  const own = title?.trim() === page.name ? heading : '';
  const links: Editable['links'] = [];
  // How much shorter the text got so far.
  let saved = 0;
  const text = replaceLinks(body.slice(own.length), pages, page, ({ code, name }, at) => {
    links.push({ code, name, at: at - saved });
    saved += code.length - name.length;
    return name;
  });
  return { heading: own, text, links };
}

/**
 * The page's new text, from what a person made of `editableText(body)`. A link stays where
 * its name was kept, and follows a name that was moved. Where the name is gone, so is the link.
 */
export function savedText(body: string, edited: string, page: MapPage, pages: MapPage[]): string {
  const { heading, text, links } = editableText(body, page, pages);
  if (edited === text) return body;
  const [before, after] = [wordsOf(text), wordsOf(edited)];
  const match = matchWords(before, after);
  const startsOf = (words: string[]) => {
    let at = 0;
    return words.map((word) => {
      at += word.length;
      return at - word.length;
    });
  };
  const [from, to] = [startsOf(before), startsOf(after)];
  /** Characters of the edited text that were there before. */
  const kept = new Set(match.filter((i) => i >= 0).map((i) => to[i]));
  const taken: { start: number; end: number; code: string }[] = [];
  const free = (start: number, end: number) =>
    taken.every((other) => end <= other.start || start >= other.end);
  const put = (start: number, { code, name }: Editable['links'][number]) => {
    if (start < 0 || !free(start, start + name.length)) return false;
    if (!edited.startsWith(name, start)) return false;
    taken.push({ start, end: start + name.length, code });
    return true;
  };

  const moved = links.filter((link) => {
    // The word the name starts in, and the same word in the edited text.
    const word = from.findLastIndex((start) => start <= link.at);
    const now = match[word] ?? -1;
    return now < 0 || !put((to[now] ?? 0) + link.at - (from[word] ?? 0), link);
  });
  for (const link of moved) {
    // Only in words that are new: a name that stood there as plain text stays plain.
    let at = edited.indexOf(link.name);
    while (at >= 0) {
      const word = to.findLastIndex((start) => start <= at);
      if (!kept.has(to[word]) && put(at, link)) break;
      at = edited.indexOf(link.name, at + 1);
    }
  }

  let result = '';
  let end = 0;
  for (const link of taken.sort((a, b) => a.start - b.start)) {
    result += edited.slice(end, link.start) + link.code;
    end = link.end;
  }
  return heading + result + edited.slice(end);
}
