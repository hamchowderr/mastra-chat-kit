'use client';

import { PageMark, TalkShape, talkHref, talkTitle } from '@/components/knowledge/page-marks';
import { topicClass } from '@/components/knowledge/topic-colors';
import { type Circle, RINGS, shareText } from '@/lib/agent-controller/knowledge-circle';
import { cn } from '@/lib/utils';

/**
 * The map as a list (bead mastra-chat-kit-m7r.5): one block per topic with the same share as
 * on the Circle, its most-opened pages first. The first view on a phone.
 */
export function KnowledgeGroups({
  circle,
  colorOf,
  selectedId,
  openId,
  found,
  onSelect,
}: {
  circle: Circle;
  colorOf: (topicId: string | undefined) => number;
  selectedId: string | undefined;
  /** The page the agent has open now. */
  openId: string | undefined;
  /** The pages a question found: the others are dimmed. Missing: no question. */
  found: ReadonlySet<string> | undefined;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="-mb-3.5 columns-[17rem] gap-3.5">
      {circle.topics.map((topic) => {
        const marks = circle.marks
          .filter((m) => m.page.topicId === topic.id)
          .sort((a, b) => b.opens - a.opens);
        const talks = circle.talks.filter((t) => t.topicId === topic.id);
        return (
          <section
            key={topic.id ?? 'none'}
            aria-label={topic.name}
            className={cn(
              topicClass(colorOf(topic.id)),
              'mb-3.5 break-inside-avoid rounded-[20px] bg-[color-mix(in_oklab,var(--topic)_12%,var(--background))] px-2 pt-4 pb-2.5',
            )}
          >
            <h2 className="px-3 font-semibold text-(--topic-text) text-lg">{topic.name}</h2>
            <p className="px-3 pb-2 text-sm text-zinc-700 dark:text-zinc-300">
              {shareText(topic)}, {topic.pages} {topic.pages === 1 ? 'page' : 'pages'}
            </p>
            <ul>
              {marks.map(({ page, opens, ring }) => (
                <li key={page.id}>
                  <button
                    type="button"
                    data-page-id={page.id}
                    data-found={found?.has(page.id) ? '' : undefined}
                    aria-pressed={page.id === selectedId}
                    onClick={() => onSelect(page.id)}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left hover:bg-card focus-visible:outline-2 focus-visible:outline-ring',
                      (page.id === selectedId || found?.has(page.id)) && 'bg-card font-medium',
                      // Dimmed by color, so the name still has enough contrast to read.
                      found && !found.has(page.id) && 'text-sm text-zinc-700 dark:text-zinc-400',
                    )}
                  >
                    <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-4 shrink-0">
                      <PageMark
                        color={colorOf(page.topicId)}
                        r={13}
                        opened={opens > 0}
                        dim={found && !found.has(page.id)}
                      />
                    </svg>
                    <span className="min-w-0 flex-1 truncate">{page.name}</span>
                    <span className="shrink-0 text-sm text-zinc-700 dark:text-zinc-300">
                      {found?.has(page.id)
                        ? 'Found'
                        : page.id === openId
                          ? 'Open now'
                          : opens
                            ? RINGS[ring]?.name
                            : 'Never read'}
                    </span>
                  </button>
                </li>
              ))}
              {talks.map(({ talk, last }) => (
                <li key={talk.id}>
                  <a
                    href={talkHref(talk)}
                    data-thread-id={talk.id}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-4 shrink-0">
                      <TalkShape r={13} opened={last !== undefined} />
                    </svg>
                    <span className="min-w-0 flex-1 truncate">{talkTitle(talk)}</span>
                    <span className="shrink-0 text-sm text-zinc-700 dark:text-zinc-300">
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
