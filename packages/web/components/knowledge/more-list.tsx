'use client';

import { useState } from 'react';
import { pagesText } from '@/components/knowledge/map-units';
import { PageDot } from '@/components/knowledge/page-pie';
import { readersOf } from '@/lib/agent-controller/knowledge-readers';
import { type PageView, type Scope, topicName } from '@/lib/agent-controller/knowledge-view';
import { fetchPages, type MapPage, type MapTopic } from '@/lib/agent-controller/use-knowledge-map';

// What the knowledge map has no room for, as a list (bead mastra-chat-kit-m7r.14).

/** What a list of pages is of. */
export function listName(
  { look }: Scope,
  names: string | undefined,
  topic: string | undefined,
): string {
  if (names && look === 'behind') return `Changed since ${names} read them`;
  if (names && look === 'one') return `Only ${names} reads`;
  return topic ?? (names ? `Read by ${names}` : 'All pages');
}

const row =
  'flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 dark:hover:bg-zinc-800';
const side = 'shrink-0 text-[15px] text-zinc-600 tabular-nums dark:text-zinc-300';

export function TopicList({
  topics,
  onOpen,
}: {
  topics: MapTopic[];
  onOpen: (topicId: string) => void;
}) {
  return (
    <ul className="-mx-2.5">
      {topics.map((topic) => (
        <li key={topic.id}>
          <button type="button" onClick={() => onOpen(topic.id)} className={row}>
            <span className="min-w-0 flex-1">{topicName(topic)}</span>
            <span className={side}>{pagesText(topic.pages)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** How many more rows each press adds. */
const STEP = 50;

/** Every page of a view, the most read first, a part at a time. */
export function PageList({
  view,
  large,
  onSelect,
}: {
  view: PageView;
  /** `view` has only its first pages. */
  large: boolean;
  onSelect: (pageId: string) => void;
}) {
  const [shown, setShown] = useState(STEP);
  const [loaded, setLoaded] = useState<MapPage[]>([]);
  const [state, setState] = useState<'loading' | 'failed'>();
  // The map's own copy of a page is the newer one.
  const pages = [...new Map([...view.pages, ...loaded].map((p) => [p.id, p])).values()];
  const more = async () => {
    const next = shown + STEP;
    if (large && next > pages.length && pages.length < view.total) {
      setState('loading');
      try {
        const { pages: found } = await fetchPages(view.scope, pages.length);
        setLoaded((before) => [...before, ...found]);
      } catch {
        setState('failed');
        return;
      }
    }
    setState(undefined);
    setShown(next);
  };
  return (
    <div className="flex flex-col gap-3">
      <ul className="-mx-2.5">
        {pages.slice(0, shown).map((page) => {
          const readers = readersOf(page).length;
          return (
            <li key={page.id}>
              <button type="button" onClick={() => onSelect(page.id)} className={row}>
                <PageDot page={page} className="size-[18px] shrink-0" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{page.name}</span>
                <span className={side}>
                  {readers ? `${readers} ${readers === 1 ? 'agent' : 'agents'}` : 'nobody'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {state === 'failed' && <p role="alert">Could not load more pages. Try again.</p>}
      {shown < view.total && (
        <button
          type="button"
          disabled={state === 'loading'}
          onClick={more}
          className="min-h-11 self-start rounded-xl bg-foreground px-5 font-medium text-background focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:opacity-60"
        >
          {state === 'loading' ? 'Loading…' : `Show ${Math.min(STEP, view.total - shown)} more`}
        </button>
      )}
    </div>
  );
}
