'use client';

import {
  ActivityIcon,
  BellIcon,
  BellOffIcon,
  CheckIcon,
  ExternalLinkIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { StatusMark } from '@/components/monitor/status-marks';
import {
  controllerSession,
  failureReason,
  notTakenReason,
  SELF_SESSION,
  workSession,
} from '@/lib/agent-controller/controller-session';
import {
  costLine,
  isUnread,
  markThreadSeen,
  type SummaryCount,
  summaryCounts,
  type ThreadCost,
  useMonitorAlerts,
  useSeen,
  useThreadCosts,
  useTitleCount,
} from '@/lib/agent-controller/monitor-extras';
import { type CommandSystem, toolMark } from '@/lib/agent-controller/tool-marks';
import {
  type MonitorCard,
  STATUS_LABEL,
  type UseAgentMonitorOptions,
  useAgentMonitor,
} from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

/** "3 min", "45 s", "2 h" since `since`. */
export function elapsed(since: number, now: number): string {
  const s = Math.max(0, Math.round((now - since) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.round(m / 60)} h`;
}

/** Whether the system asks for reduced motion. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    setReduced(query.matches);
    const on = () => setReduced(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** A square icon button: the word is its accessible name and its tooltip. */
const iconButton =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60';

const button =
  'inline-flex min-h-6 min-w-6 items-center gap-1 rounded-md px-2.5 py-1.5 font-medium text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60';

function AgentCard({
  card,
  now,
  still,
  system,
  unread,
  cost,
  onError,
  onChanged,
}: {
  card: MonitorCard;
  now: number;
  still: boolean;
  /** Where the agents' commands run. */
  system: CommandSystem | undefined;
  /** Finished after the user last opened it. */
  unread: boolean;
  cost: ThreadCost | undefined;
  onError: (message: string) => void;
  /** After Resume: read the schedules and threads again. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const session = () => controllerSession(card.work ? workSession(card.threadId) : SELF_SESSION);
  const who = card.agentName === 'Chat' ? card.title : card.agentName;

  const decide = async (approve: boolean) => {
    if (!card.toolCallId) return;
    setBusy(true);
    try {
      const ack = (await session().approveTool(card.toolCallId, approve)) as {
        ok: boolean;
        reason?: string;
      };
      if (!ack.ok) onError(notTakenReason(ack.reason));
    } catch (err) {
      onError(failureReason(err));
    } finally {
      setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    try {
      await session().abort();
    } catch (err) {
      onError(failureReason(err));
    } finally {
      setBusy(false);
    }
  };

  // Resume what is on hold. A goal: Mastra's goal API on the thread's Session (the main chat
  // switches to the thread first), with a spent budget raised by one more round (Mastra's
  // docs-harness-goals.md: "Raise maxRuns, then resume the objective"), then one turn so the
  // agent carries on. A schedule: Mastra's schedules.resume through the kit's route.
  const resume = async () => {
    const held = card.paused;
    if (!held) return;
    setBusy(true);
    try {
      if (held.kind === 'schedule') {
        const res = await fetch(
          `/api/agent-controller/schedules/${encodeURIComponent(held.scheduleId)}/resume`,
          { method: 'POST' },
        );
        if (!res.ok) throw new Error(`Could not resume the schedule (${res.status}).`);
      } else {
        const s = session();
        if (!card.work) {
          const state = await s.state();
          if (state.threadId !== card.threadId) await s.switchThread(card.threadId);
        }
        const budget = held.maxRuns ?? 50;
        await s.updateGoal({
          status: 'active',
          ...(held.runsUsed >= budget ? { maxRuns: held.runsUsed + budget } : {}),
        });
        await s.sendMessage('Continue toward the goal.');
      }
      onChanged();
    } catch (err) {
      onError(failureReason(err));
    } finally {
      setBusy(false);
    }
  };

  const running = card.status === 'working' || card.status === 'quiet';
  const approval = card.status === 'needs-you' && card.waitingOn === 'approval' && card.toolCallId;
  const role = card.agentName === 'Chat' ? 'Main chat' : 'Work thread';
  const spent = costLine(cost);
  return (
    // One row per agent, like a contact list: its own character, who it is, what it is
    // doing in one line, and buttons only where the user has to act (docs/agent-monitor.md).
    <li
      data-thread-id={card.threadId}
      className={cn(
        'flex flex-wrap items-start gap-3 px-4 py-3 sm:flex-nowrap',
        // A bar down the left edge, not a tint: muted text must keep its contrast (axe).
        card.status === 'needs-you' &&
          'shadow-[inset_4px_0_0] shadow-blue-700 dark:shadow-blue-400',
      )}
    >
      <AgentAvatar
        status={card.status}
        agentId={card.agentId}
        tool={card.tool}
        helper={Boolean(card.helper)}
        system={system}
        still={still}
      />
      <div className="min-w-0 flex-1">
        {/* The name always shows in full: the title gives way, on its own line on a phone. */}
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 sm:flex-nowrap">
          <span className="break-words font-medium sm:shrink-0">{card.agentName}</span>
          {unread && (
            <span className="flex shrink-0 items-center gap-1 font-medium text-blue-700 text-xs dark:text-blue-400">
              <span aria-hidden className="size-2 rounded-full bg-current" />
              Unread
            </span>
          )}
          <span className="shrink-0 rounded border px-1.5 py-0.5 text-xs text-zinc-700 dark:text-zinc-300">
            {role}
          </span>
          <span className="w-full min-w-0 truncate text-muted-foreground text-sm sm:w-auto">
            {card.title}
          </span>
        </p>
        <p className="text-sm">
          <span className="font-medium">{STATUS_LABEL[card.status]}</span>
          <span className="text-muted-foreground"> for {elapsed(card.since, now)}</span>
          {spent && <span className="text-muted-foreground"> · {spent}</span>}
          {running && card.tool && (
            <span className="text-muted-foreground"> · {toolMark(card.tool).label}</span>
          )}
        </p>
        {card.paused ? (
          <p className="line-clamp-2 text-sm">
            {card.paused.kind === 'goal'
              ? `Goal paused: "${card.paused.objective}"${
                  card.paused.maxRuns
                    ? ` · ${card.paused.runsUsed} of ${card.paused.maxRuns} tries used`
                    : ''
                }`
              : `Schedule paused: "${card.paused.name}"`}
          </p>
        ) : (
          card.detail && (
            // What a waiting agent asks gets three lines; other details one.
            <p
              className={cn(
                'text-sm',
                card.status === 'needs-you'
                  ? 'line-clamp-3 break-words'
                  : 'truncate text-muted-foreground',
              )}
            >
              {card.detail}
            </p>
          )
        )}
      </div>
      <div className="flex w-full flex-wrap justify-end gap-1.5 sm:w-auto sm:shrink-0">
        {approval && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => decide(true)}
              aria-label={`Approve, ${who}`}
              title="Approve"
              className={cn(iconButton, 'bg-primary text-primary-foreground')}
            >
              <CheckIcon aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => decide(false)}
              aria-label={`Decline, ${who}`}
              title="Decline"
              className={cn(iconButton, 'border bg-background')}
            >
              <XIcon aria-hidden className="size-4" />
            </button>
          </>
        )}
        {card.paused && (
          <button
            type="button"
            disabled={busy}
            onClick={resume}
            aria-label={`Resume ${card.paused.kind}, ${who}`}
            className={cn(button, 'bg-primary text-primary-foreground')}
          >
            <PlayIcon aria-hidden className="size-4" />
            {card.paused.kind === 'goal' ? 'Resume goal' : 'Resume schedule'}
          </button>
        )}
        {(running || card.status === 'needs-you') && (
          <button
            type="button"
            disabled={busy}
            onClick={stop}
            aria-label={`Stop, ${who}`}
            title="Stop"
            className={cn(iconButton, 'border bg-background')}
          >
            <SquareIcon aria-hidden className="size-3.5" />
          </button>
        )}
        <a
          href={`/#thread=${encodeURIComponent(card.threadId)}`}
          aria-label={`Open, ${who}`}
          title="Open"
          onClick={() => markThreadSeen(card.threadId)}
          className={cn(iconButton, 'text-muted-foreground hover:bg-muted hover:text-foreground')}
        >
          <ExternalLinkIcon aria-hidden className="size-4" />
        </a>
      </div>
    </li>
  );
}

/** One count in the header, in the same icon and color as the status bubble on the rows. */
function CountChip({ count }: { count: SummaryCount }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-2.5 pl-0.5 text-sm">
      {count.key === 'unread' ? (
        <span aria-hidden className="flex size-5 items-center justify-center">
          <span className="size-2 rounded-full bg-blue-700 dark:bg-blue-400" />
        </span>
      ) : count.key === 'working' ? (
        <span
          aria-hidden
          className="flex size-5 items-center justify-center rounded-full bg-blue-700 text-white"
        >
          <ActivityIcon className="size-3" strokeWidth={3} />
        </span>
      ) : (
        <StatusMark status={count.key} className="size-5" />
      )}
      <span>
        <span className="font-medium">{count.count}</span> {count.label}
      </span>
    </span>
  );
}

/** What the monitor knows, for a page that shows more above the rows. */
export type MonitorView = {
  cards: MonitorCard[];
  connected: boolean;
  /** Nothing moves: the person paused it, or their system asks for less motion. */
  still: boolean;
};

/**
 * Every agent of the signed-in user as a row, waiting ones first, with approve, decline
 * and stop on the cards that need them (bead mastra-chat-kit-0z6.5). A question is
 * answered in its thread. Statuses are announced without moving focus; only Waiting on
 * you, Failed and No signal are announced, several at once as one message.
 */
export function AgentMonitor({
  className,
  title,
  top,
  ...options
}: UseAgentMonitorOptions & {
  className?: string;
  /** The heading over the rows, on a page with a name of its own. */
  title?: string;
  /** Shown above the heading. */
  top?: (monitor: MonitorView) => ReactNode;
}) {
  const { cards, connected, system, announcement, now, refreshThreads, refreshSignal } =
    useAgentMonitor(options);
  const seen = useSeen();
  const costs = useThreadCosts(refreshSignal);
  const unread = (card: MonitorCard) => isUnread(card, seen[card.threadId]);
  const unreadCount = cards.filter(unread).length;
  const counts = summaryCounts(cards, unreadCount);
  useTitleCount(cards.filter((c) => c.status === 'needs-you').length);
  const { alerts, toggleAlerts } = useMonitorAlerts(cards);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const still = paused || reduced;

  // When cards change order, the keyboard focus stays on the same agent's same control: a
  // browser can drop focus from a node that moves, so it is put back right after.
  const list = useRef<HTMLUListElement>(null);
  const focused = useRef<{ thread: string; label: string } | null>(null);
  const onFocus = (e: React.FocusEvent<HTMLUListElement>) => {
    const target = e.target as HTMLElement;
    const thread = target.closest('li')?.getAttribute('data-thread-id');
    const label = target.getAttribute('aria-label');
    focused.current = thread && label ? { thread, label } : null;
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after each reorder of the cards
  useLayoutEffect(() => {
    const want = focused.current;
    if (!want || !list.current) return;
    if (list.current.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const li = [...list.current.querySelectorAll('li')].find(
      (el) => el.getAttribute('data-thread-id') === want.thread,
    );
    const control = [...(li?.querySelectorAll<HTMLElement>('[aria-label]') ?? [])].find(
      (el) => el.getAttribute('aria-label') === want.label,
    );
    control?.focus();
  }, [cards]);

  return (
    <div className={cn('mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 sm:p-6', className)}>
      {top?.({ cards, connected, still })}
      <header className="flex flex-wrap items-center justify-between gap-2">
        {title ? (
          <h2 className="font-semibold text-lg">{title}</h2>
        ) : (
          <h1 className="font-semibold text-xl">Agents</h1>
        )}
        <div className="flex flex-wrap gap-2">
          {alerts !== 'unsupported' && (
            <button
              type="button"
              aria-pressed={alerts === 'on'}
              disabled={alerts === 'blocked'}
              onClick={toggleAlerts}
              title={
                alerts === 'blocked'
                  ? 'Notifications are blocked for this site in the browser settings.'
                  : 'Notify me when an agent needs me or fails while this tab is in the background.'
              }
              className={cn(button, 'border bg-background')}
            >
              {alerts === 'on' ? (
                <BellIcon aria-hidden className="size-4" />
              ) : (
                <BellOffIcon aria-hidden className="size-4" />
              )}
              {alerts === 'on'
                ? 'Alerts on'
                : alerts === 'blocked'
                  ? 'Alerts blocked'
                  : 'Alerts off'}
            </button>
          )}
          <button
            type="button"
            aria-pressed={paused}
            onClick={() => setPaused((p) => !p)}
            className={cn(button, 'border bg-background')}
          >
            {paused ? (
              <PlayIcon aria-hidden className="size-4" />
            ) : (
              <PauseIcon aria-hidden className="size-4" />
            )}
            {paused ? 'Play motion' : 'Pause motion'}
          </button>
        </div>
      </header>
      {connected && counts.length ? (
        // Not a list: the rows are the page's list items, and the chips read as one line.
        <p className="-mt-1 flex flex-wrap gap-1.5">
          {counts.map((c) => (
            <CountChip key={c.key} count={c} />
          ))}
        </p>
      ) : (
        <p className="text-muted-foreground text-sm">
          {connected ? 'Live, nothing running' : 'Connecting to the status feed…'}
        </p>
      )}

      {/* Status changes are read here, polite, never moving focus. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {error && (
        <p role="alert" className="text-red-700 text-sm dark:text-red-400">
          {error}
        </p>
      )}
      {cards.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No agents yet. Start a chat and it shows up here.
        </p>
      ) : (
        // Keyed by thread, so a card that moves keeps its DOM node and the keyboard focus.
        <ul
          ref={list}
          onFocus={onFocus}
          className="divide-y overflow-hidden rounded-xl border bg-card text-card-foreground"
        >
          {cards.map((card) => (
            <AgentCard
              key={card.threadId}
              card={card}
              now={now}
              still={still}
              system={system}
              unread={unread(card)}
              cost={costs[card.threadId]}
              onError={setError}
              onChanged={refreshThreads}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
