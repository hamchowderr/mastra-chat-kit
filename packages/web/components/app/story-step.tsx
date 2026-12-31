'use client';

import type { ReactNode } from 'react';
import { small } from '@/components/knowledge/page-style';
import { elapsed } from '@/components/monitor/agent-monitor';
import { StatusMark } from '@/components/monitor/status-marks';
import type { StoryAgent } from '@/lib/agent-controller/agent-stories';
import { NO_TOPIC } from '@/lib/agent-controller/knowledge-readers';
import {
  costLine,
  isUnread,
  markThreadSeen,
  type ThreadCost,
} from '@/lib/agent-controller/monitor-extras';
import { toolMark } from '@/lib/agent-controller/tool-marks';
import {
  approvalLine,
  type MonitorCard,
  STATUS_LABEL,
} from '@/lib/agent-controller/use-agent-monitor';
import type { KnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { useMapPart } from '@/lib/agent-controller/use-map-parts';
import { cn } from '@/lib/utils';

// What one step of a story says (bead mastra-chat-kit-m7r.19): the sentence, and beside it the
// thing itself on a white sheet.

export const threadLink = (threadId: string) => `/#thread=${encodeURIComponent(threadId)}`;

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** The white sheet. It scrolls inside itself, so the page never has to. */
function Sheet({
  title,
  label,
  under,
  children,
}: {
  title: ReactNode;
  label: string;
  under?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: long text is scrolled with the keyboard
      tabIndex={0}
      data-sheet
      className="relative max-h-full min-h-0 self-start overflow-y-auto rounded-[18px] bg-card px-[18px] py-4 text-[15px] leading-normal shadow-[0_24px_50px_-36px_#0008] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 @3xl/story:col-start-2 @3xl/story:row-span-full @3xl/story:self-center @3xl/story:px-[26px] @3xl/story:py-[22px] @3xl/story:text-base"
    >
      <h3 className="break-words font-semibold text-lg leading-tight @3xl/story:text-[21px]">
        {title}
      </h3>
      {under && <p className={cn(small, 'mt-0.5')}>{under}</p>}
      {children && <div className="mt-3">{children}</div>}
    </section>
  );
}

/** A conversation's title, which opens it. */
function ChatLink({ card }: { card: MonitorCard }) {
  return (
    <a
      href={threadLink(card.threadId)}
      onClick={() => markThreadSeen(card.threadId)}
      className="break-words text-foreground underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      {card.title}
    </a>
  );
}

/** The sentence of a conversation: what it asks, why it failed, or what it is doing. */
export function sentenceOf(card: MonitorCard, helper: boolean): string {
  switch (card.status) {
    case 'needs-you':
      return card.waitingOn === 'question'
        ? 'Has a question for you'
        : approvalLine(card.tool, undefined).replace(/\.$/, '');
    case 'failed':
      return 'This did not work';
    case 'working':
      return helper
        ? `Helping ${card.agentName}`
        : card.tool
          ? toolMark(card.tool).label
          : 'Working';
    case 'quiet':
      return 'Working, but silent for a while';
    case 'paused':
      return card.paused?.kind === 'goal' ? 'The goal is paused' : 'The schedule is paused';
    case 'queued':
      return 'Waiting for its turn';
    default:
      return STATUS_LABEL[card.status];
  }
}

/** The conversation itself: what it is about, what it asks or does, how long and what it cost. */
export function ConversationSheet({
  card,
  cost,
  now,
}: {
  card: MonitorCard;
  cost: ThreadCost | undefined;
  now: number;
}) {
  const waiting = card.status === 'needs-you';
  const held = card.paused;
  const kind = card.work ? 'Work thread' : 'Main chat';
  const asks = waiting ? card.ask : undefined;
  const text = waiting
    ? !asks && card.waitingOn === 'question' && 'Open the chat to read it.'
    : held
      ? held.kind === 'goal'
        ? held.objective
        : held.name
      : card.detail;
  const facts: [string, string | undefined][] = [
    [
      waiting
        ? 'Waiting'
        : card.status === 'working' || card.status === 'quiet'
          ? 'Busy for'
          : 'Since',
      waiting || card.status === 'working' || card.status === 'quiet'
        ? elapsed(card.since, now)
        : `${elapsed(card.since, now)} ago`,
    ],
    [
      'Tries used',
      held?.kind === 'goal' && held.maxRuns ? `${held.runsUsed} of ${held.maxRuns}` : undefined,
    ],
    ['Used so far', costLine(cost)],
  ];
  return (
    <Sheet
      // What it asks comes first, so that it shows on the smallest screen too.
      title={asks ?? <ChatLink card={card} />}
      label={card.title}
      under={
        asks ? (
          <>
            {kind}: <ChatLink card={card} />
          </>
        ) : (
          kind
        )
      }
    >
      {text && <p className="whitespace-pre-wrap break-words">{text}</p>}
      <dl className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5', text && 'mt-3.5')}>
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name} className="contents">
                <dt className="text-zinc-600 dark:text-zinc-300">{name}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ),
        )}
      </dl>
    </Sheet>
  );
}

/** Conversations that are over, each one a link that opens it. */
export function EarlierSheet({
  cards,
  seen,
  costs,
  now,
}: {
  cards: MonitorCard[];
  seen: Record<string, number>;
  costs: Record<string, ThreadCost>;
  now: number;
}) {
  return (
    <Sheet title="Earlier conversations" label="Earlier conversations">
      <ul className="-mx-2 grid gap-1">
        {cards.map((card) => {
          const spent = costLine(costs[card.threadId]);
          return (
            <li key={card.threadId}>
              <a
                href={threadLink(card.threadId)}
                onClick={() => markThreadSeen(card.threadId)}
                className="grid grid-cols-[22px_minmax(0,1fr)] gap-x-3 rounded-xl px-2 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
              >
                <StatusMark status={card.status} className="mt-0.5 size-[22px]" />
                <span className="min-w-0">
                  <span className="block break-words font-medium">{card.title}</span>
                  <span className={cn(small, 'block')}>
                    {isUnread(card, seen[card.threadId]) && (
                      <span className="font-medium text-blue-700 dark:text-blue-400">
                        Not opened yet,{' '}
                      </span>
                    )}
                    {STATUS_LABEL[card.status]} {elapsed(card.since, now)} ago
                    {spent && `, ${spent}`}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

/** How many topics the sheet lists. */
const TOPICS = 5;

/** The topics an agent reads most. */
export function KnowledgeSheet({
  agent,
  map,
  now,
}: {
  agent: StoryAgent;
  map: KnowledgeMap;
  now: number;
}) {
  const part = useMapPart(map, { agentId: agent.id }, 1, now);
  const topics = (part?.topics ?? [])
    .map((t) => ({ ...t, count: t.readers?.[agent.id]?.count ?? 0 }))
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count);
  const most = topics[0]?.count ?? 1;
  return (
    <Sheet title="Reads most" label="Reads most" under={part ? undefined : 'Loading…'}>
      <ul className="grid gap-3">
        {topics.slice(0, TOPICS).map((t) => (
          <li key={t.id} className="grid gap-1.5">
            <span className="flex justify-between gap-4">
              <span className="min-w-0 break-words font-medium">{t.name || NO_TOPIC}</span>
              <span className="shrink-0 text-zinc-600 dark:text-zinc-300">
                {plural(t.count, 'read')}
              </span>
            </span>
            <span
              aria-hidden
              className="block h-1.5 rounded-full bg-(--tint)"
              style={{ width: `${(t.count / most) * 100}%` }}
            />
          </li>
        ))}
      </ul>
      {topics.length > TOPICS && (
        <p className={cn(small, 'mt-3')}>And {plural(topics.length - TOPICS, 'more topic')}.</p>
      )}
      {topics.some((t) => t.test) && (
        <p className="mt-3 text-amber-900 text-sm dark:text-amber-300">
          This includes made-up test pages.
        </p>
      )}
    </Sheet>
  );
}
