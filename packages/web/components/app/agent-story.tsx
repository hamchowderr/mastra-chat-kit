'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useRef } from 'react';
import {
  ConversationSheet,
  EarlierSheet,
  KnowledgeSheet,
  sentenceOf,
  threadLink,
} from '@/components/app/story-step';
import { mainButton, quietButton } from '@/components/knowledge/page-style';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { useAgentLook } from '@/components/monitor/agent-face';
import {
  earlierOf,
  holds,
  partsOf,
  type Step,
  type StoryAgent,
} from '@/lib/agent-controller/agent-stories';
import { markThreadSeen, type ThreadCost } from '@/lib/agent-controller/monitor-extras';
import { type MonitorCard, STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import type { useCardActions } from '@/lib/agent-controller/use-card-actions';
import type { KnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

// A story moves on after 6 seconds. The line at its top is the clock: it stands still under the
// mouse and while the keyboard is on something in the story, and does not run at all when motion
// is paused or the system asks for less of it.
const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  .story-pop { animation: story-pop .32s cubic-bezier(.2,.8,.2,1) }
  .story-run { animation: story-run 6s linear both; transform-origin: left }
}
.story:has(:focus-visible) .story-run { animation-play-state: paused }
@media (hover: hover) { .story:hover .story-run { animation-play-state: paused } }
@keyframes story-pop {
  from { clip-path: circle(3% at var(--x, 50%) 0); opacity: .4 }
  to { clip-path: circle(150% at var(--x, 50%) 0); opacity: 1 }
}
@keyframes story-run { from { transform: scaleX(var(--from, 0)) } to { transform: none } }
`;

/** What the person just did in a conversation, until they go on. */
export type Answer = { threadId: string; toolCallId?: string; said: string };

/** Whether `card` is still where the answer left it: not asking for the next thing. */
export const isAnswered = (card: MonitorCard | undefined, answer: Answer | undefined): boolean =>
  card !== undefined &&
  answer?.threadId === card.threadId &&
  !(card.status === 'needs-you' && card.toolCallId !== answer.toolCallId);

/** Where an arrow or a button leads. */
export type Way = { label: string; go: () => void };

/** One agent's story: its parts as lines at the top, and the open step under them. */
export function AgentStory({
  agent,
  steps,
  step,
  answer,
  from,
  still,
  connected,
  seen,
  costs,
  map,
  now,
  actions,
  heading,
  before,
  after,
  nextWaiting,
  onStep,
  onAnswer,
}: {
  agent: StoryAgent;
  steps: Step[];
  step: Step | undefined;
  answer: Answer | undefined;
  /** Where on the row it was opened, so that it grows from there. */
  from: string | undefined;
  still: boolean;
  connected: boolean;
  seen: Record<string, number>;
  costs: Record<string, ThreadCost>;
  map: KnowledgeMap | undefined;
  now: number;
  actions: ReturnType<typeof useCardActions>;
  heading: Ref<HTMLHeadingElement>;
  before: Way | undefined;
  after: Way | undefined;
  /** To the next conversation that waits. */
  nextWaiting: Way | undefined;
  onStep: (id: string) => void;
  onAnswer: (answer: Answer) => void;
}) {
  const tint = tintClass(useAgentLook(agent.id).color);
  const parts = partsOf(steps, step);
  const card = step?.card;
  const answered = isAnswered(card, answer);
  // The answer comes first then; the title on the sheet opens the chat.
  const asksOk = card?.status === 'needs-you' && card.waitingOn === 'approval' && !answered;
  const next = steps[steps.findIndex((s) => s.id === step?.id) + 1];
  const runs = !still && connected && next !== undefined && !holds(step) && !answered;

  // The button that was pressed is gone after an answer: the keyboard goes on from its place.
  const words = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (answered && document.activeElement === document.body) {
      words.current?.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true });
    }
  }, [answered]);

  const own = card && card.agentId === agent.id;
  const status = card && own ? card.status : agent.status;
  return (
    <section
      aria-label={`${agent.name}, story`}
      data-story={agent.id}
      className={cn(
        'story @container/story relative min-h-0 flex-1 overflow-hidden rounded-[26px] bg-[color-mix(in_oklab,var(--tint)_13%,var(--background))]',
        tint,
      )}
    >
      <style href="agent-story" precedence="default">
        {MOTION}
      </style>
      <div
        key={agent.id}
        style={from ? ({ '--x': from } as React.CSSProperties) : undefined}
        className={cn(
          'grid size-full grid-rows-[auto_minmax(0,1fr)] gap-2',
          from && !still && 'story-pop',
        )}
      >
        <nav aria-label="Parts of this story" className="px-3.5 pt-2 @3xl/story:px-6">
          <ol className="flex gap-2">
            {parts.map((part) => (
              <li key={part.part} className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-current={part.at === undefined ? undefined : 'step'}
                  onClick={() => onStep(part.first)}
                  className={cn(
                    'grid min-h-11 w-full content-center gap-1.5 rounded-lg text-left text-[15px] leading-tight hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
                    part.at === undefined
                      ? 'text-zinc-700 dark:text-zinc-300'
                      : 'font-semibold text-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className="block h-1 overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--tint)_28%,var(--background))]"
                  >
                    {part.at !== undefined && (
                      <span
                        key={step?.id}
                        data-clock={runs ? '' : undefined}
                        className={cn(
                          'block h-full rounded-full bg-foreground',
                          runs && 'story-run',
                        )}
                        style={
                          {
                            width: `${((part.at + 1) / part.count) * 100}%`,
                            '--from': part.at / (part.at + 1),
                          } as React.CSSProperties
                        }
                        {...(runs && next ? { onAnimationEnd: () => onStep(next.id) } : {})}
                      />
                    )}
                  </span>
                  <span className="break-words">
                    {part.name}
                    {part.count > 1 && (
                      <span className="font-normal">
                        {part.at === undefined
                          ? ` (${part.count})`
                          : ` ${part.at + 1} of ${part.count}`}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div
          className={cn(
            'mx-auto grid size-full min-h-0 max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-2.5 px-4 pb-4 @3xl/story:gap-x-11 @3xl/story:gap-y-4 @3xl/story:px-[88px]',
            step
              ? 'grid-rows-[auto_minmax(0,1fr)_auto] @3xl/story:grid-cols-2 @3xl/story:grid-rows-[1fr_auto_auto_1fr]'
              : 'content-center',
          )}
        >
          <div
            className={cn(
              'flex min-h-11 items-center gap-3 self-end @3xl/story:row-start-2',
              // The arrows stand beside the name there.
              before ? '@max-3xl/story:pr-[96px]' : '@max-3xl/story:pr-12',
            )}
          >
            <AgentAvatar
              status={connected ? status : 'no-signal'}
              agentId={agent.id}
              {...(card?.tool ? { tool: card.tool } : {})}
              helper={Boolean(own && card?.helper)}
              size={52}
              still={still}
              full
              className="max-sm:size-11!"
            />
            <div className="min-w-0">
              <h2
                ref={heading}
                tabIndex={-1}
                className="break-words font-semibold text-lg leading-tight outline-none"
              >
                {agent.name}
              </h2>
              <p className="text-zinc-700 dark:text-zinc-300">
                {connected ? STATUS_LABEL[status] : `Last known: ${STATUS_LABEL[status]}`}
              </p>
            </div>
          </div>
          <div
            ref={words}
            className="@max-3xl/story:order-2 @max-3xl/story:self-end @3xl/story:row-start-3"
          >
            <p className="text-balance font-semibold text-[22px] leading-[1.16] tracking-tight @3xl/story:text-[clamp(24px,2.5vw,36px)]">
              {!step
                ? 'Has no conversation yet'
                : card
                  ? answered && card.status !== 'done'
                    ? answer?.said
                    : sentenceOf(card, !own)
                  : step.id === 'earlier'
                    ? earlierLine(earlierOf(agent).length)
                    : readLine(map?.totals.agents.find((a) => a.id === agent.id)?.pages ?? 0)}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-1.5 empty:hidden @3xl/story:mt-[22px]">
              {answered && nextWaiting && (
                <button type="button" onClick={nextWaiting.go} className={main}>
                  {nextWaiting.label}
                </button>
              )}
              {card && !answered && (
                <Actions card={card} own={Boolean(own)} actions={actions} onAnswer={onAnswer} />
              )}
              {card && !asksOk && (
                <Go
                  href={threadLink(card.threadId)}
                  onClick={() => markThreadSeen(card.threadId)}
                  // Beside a way on there is no room for both in a narrow story: the sheet's title opens the chat.
                  className={answered && nextWaiting ? '@max-sm/story:hidden' : undefined}
                >
                  {card.status === 'needs-you' && card.waitingOn === 'question' && !answered
                    ? 'Answer in the chat'
                    : 'Open chat'}
                </Go>
              )}
              {step?.id === 'knowledge' && <Go href="/knowledge">See the map</Go>}
            </div>
          </div>
          {card && (
            <ConversationSheet key={step?.id} card={card} cost={costs[card.threadId]} now={now} />
          )}
          {step?.id === 'earlier' && (
            <EarlierSheet cards={earlierOf(agent)} seen={seen} costs={costs} now={now} />
          )}
          {step?.id === 'knowledge' && map && <KnowledgeSheet agent={agent} map={map} now={now} />}
        </div>
      </div>
      {before && <Arrow way={before} back />}
      {after && <Arrow way={after} />}
    </section>
  );
}

const earlierLine = (n: number) => (n === 1 ? 'One conversation' : `${n} conversations`);
const readLine = (n: number) => `Has read ${n.toLocaleString()} ${n === 1 ? 'page' : 'pages'}`;

const main = cn(mainButton, 'min-h-[50px] rounded-[14px] px-3.5 @sm/story:px-5 @3xl/story:px-5');
const quiet = cn(
  quietButton,
  'inline-flex min-h-[50px] items-center rounded-[14px] bg-foreground/[.09] px-3 @sm/story:px-4 text-foreground hover:bg-foreground/15 dark:text-foreground dark:hover:bg-foreground/20 @3xl/story:px-5',
);

function Go({
  href,
  onClick,
  className,
  children,
}: {
  href: string;
  onClick?: () => void;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <a href={href} className={cn(quiet, className)} {...(onClick ? { onClick } : {})}>
      {children}
    </a>
  );
}

/** Approve, Decline, Stop and Resume: only what the conversation can take now. */
function Actions({
  card,
  own,
  actions: { busy, decide, stop, resume },
  onAnswer,
}: {
  card: MonitorCard;
  /** Its own conversation; one it only helps in is stopped from the agent that leads it. */
  own: boolean;
  actions: ReturnType<typeof useCardActions>;
  onAnswer: (answer: Answer) => void;
}) {
  const act = async (taken: Promise<boolean>, said: string) => {
    if (!(await taken)) return;
    onAnswer({
      threadId: card.threadId,
      said,
      ...(card.toolCallId ? { toolCallId: card.toolCallId } : {}),
    });
  };
  const waiting = card.status === 'needs-you';
  return (
    <>
      {waiting && card.waitingOn === 'approval' && card.toolCallId && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => act(decide(card, true), 'Approved')}
            className={main}
          >
            Approve
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => act(decide(card, false), 'Declined')}
            className={quiet}
          >
            Decline
          </button>
        </>
      )}
      {card.paused && (
        <button
          type="button"
          disabled={busy}
          onClick={() => act(resume(card), 'Resumed')}
          className={main}
        >
          {card.paused.kind === 'goal' ? 'Resume goal' : 'Resume schedule'}
        </button>
      )}
      {own && (waiting || card.status === 'working' || card.status === 'quiet') && (
        <button
          type="button"
          disabled={busy}
          onClick={() => act(stop(card), 'Stopped')}
          className={quiet}
        >
          Stop
        </button>
      )}
    </>
  );
}

function Arrow({ way, back = false }: { way: Way; back?: boolean }) {
  const Icon = back ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      onClick={way.go}
      aria-label={way.label}
      title={way.label}
      className={cn(
        'absolute top-[62px] z-10 grid size-11 place-items-center rounded-full bg-card hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 @3xl/story:top-[calc(50%-24px)] @3xl/story:size-12',
        back
          ? 'right-[66px] @3xl/story:right-auto @3xl/story:left-[18px]'
          : 'right-3.5 @3xl/story:right-[18px]',
      )}
    >
      <Icon aria-hidden className="size-4" />
    </button>
  );
}
