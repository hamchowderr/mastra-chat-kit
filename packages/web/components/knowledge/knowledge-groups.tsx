'use client';

import { PageMark, TalkShape, talkHref, talkTitle } from '@/components/knowledge/page-marks';
import { type Circle, RINGS, shareText } from '@/lib/agent-controller/knowledge-circle';
import { writerOf } from '@/lib/agent-controller/knowledge-pages';
import { cn } from '@/lib/utils';

/**
 * The map as a list (bead mastra-chat-kit-m7r.5): one block per topic with the same share as
 * on the Circle, its most-opened pages first. The first view on a phone.
 */
export function KnowledgeGroups({
  circle,
  selectedId,
  openId,
  found,
  onSelect,
}: {
  circle: Circle;
  selectedId: string | undefined;
  /** The page the agent has open now. */
  openId: string | undefined;
  /** The pages a question found: the others are dimmed. Missing: no question. */
  found: ReadonlySet<string> | undefined;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      {circle.topics.map((topic) => {
        const marks = circle.marks
          .filter((m) => m.page.topicId === topic.id)
          .sort((a, b) => b.opens - a.opens);
        const talks = circle.talks.filter((t) => t.topicId === topic.id);
        return (
          <section key={topic.id ?? 'none'} aria-label={topic.name}>
            <h2 className="mb-2 flex items-baseline gap-2 border-b pb-1.5 font-semibold text-sm">
              {topic.name}
              <span className="font-normal text-xs text-zinc-600 dark:text-zinc-300">
                {shareText(topic)} · {topic.pages} {topic.pages === 1 ? 'page' : 'pages'}
              </span>
            </h2>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
              {marks.map(({ page, opens, ring }) => (
                <li key={page.id}>
                  <button
                    type="button"
                    data-page-id={page.id}
                    data-found={found?.has(page.id) ? '' : undefined}
                    aria-pressed={page.id === selectedId}
                    onClick={() => onSelect(page.id)}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2 rounded-lg border bg-card px-3 text-left text-card-foreground text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
                      (page.id === selectedId || found?.has(page.id)) && 'border-foreground',
                      // Dimmed by color, so the name still has enough contrast to read.
                      found &&
                        !found.has(page.id) &&
                        'border-dashed bg-transparent text-zinc-600 dark:text-zinc-400',
                    )}
                  >
                    <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-6 shrink-0">
                      <PageMark
                        writer={writerOf(page.updatedBy)}
                        r={13}
                        opened={opens > 0}
                        dim={found && !found.has(page.id)}
                      />
                    </svg>
                    <span className="min-w-0 flex-1 truncate">{page.name}</span>
                    <span className="shrink-0 text-xs text-zinc-600 dark:text-zinc-300">
                      {found?.has(page.id)
                        ? 'Found'
                        : page.id === openId
                          ? 'Open now'
                          : opens
                            ? RINGS[ring]?.name
                            : 'Never'}
                    </span>
                  </button>
                </li>
              ))}
              {talks.map(({ talk, last }) => (
                <li key={talk.id}>
                  <a
                    href={talkHref(talk)}
                    data-thread-id={talk.id}
                    className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-dashed px-3 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                  >
                    <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-6 shrink-0">
                      <TalkShape r={13} opened={last !== undefined} />
                    </svg>
                    <span className="min-w-0 flex-1 truncate">{talkTitle(talk)}</span>
                    <span className="shrink-0 text-xs text-zinc-600 dark:text-zinc-300">
                      Conversation
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
