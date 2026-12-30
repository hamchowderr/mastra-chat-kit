'use client';

import { CheckIcon, ExternalLinkIcon, PauseIcon, PlayIcon, SquareIcon, XIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { ToolMark } from '@/components/monitor/tool-mark';
import {
  controllerSession,
  failureReason,
  notTakenReason,
  SELF_SESSION,
  workSession,
} from '@/lib/agent-controller/controller-session';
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

const button =
  'inline-flex min-h-6 min-w-6 items-center gap-1 rounded-md px-2.5 py-1.5 font-medium text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60';

function AgentCard({
  card,
  now,
  still,
  onError,
}: {
  card: MonitorCard;
  now: number;
  still: boolean;
  onError: (message: string) => void;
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

  const running = card.status === 'working' || card.status === 'quiet';
  const approval = card.status === 'needs-you' && card.waitingOn === 'approval' && card.toolCallId;
  return (
    <li
      data-thread-id={card.threadId}
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-card p-4 text-card-foreground',
        card.status === 'needs-you' && 'border-blue-700 dark:border-blue-400',
      )}
    >
      <div className="flex items-start gap-3">
        <AgentAvatar status={card.status} still={still} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{card.agentName}</p>
          <p className="truncate text-muted-foreground text-sm">{card.title}</p>
        </div>
        {running && card.tool && <ToolMark tool={card.tool} />}
      </div>
      <p className="text-sm">
        <span className="font-medium">{STATUS_LABEL[card.status]}</span>
        <span className="text-muted-foreground"> for {elapsed(card.since, now)}</span>
      </p>
      {card.detail && <p className="line-clamp-2 text-muted-foreground text-sm">{card.detail}</p>}
      <div className="flex flex-wrap gap-2">
        {approval && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => decide(true)}
              aria-label={`Approve, ${who}`}
              className={cn(button, 'bg-primary text-primary-foreground')}
            >
              <CheckIcon aria-hidden className="size-4" /> Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => decide(false)}
              aria-label={`Decline, ${who}`}
              className={cn(button, 'border bg-background')}
            >
              <XIcon aria-hidden className="size-4" /> Decline
            </button>
          </>
        )}
        {(running || card.status === 'needs-you') && (
          <button
            type="button"
            disabled={busy}
            onClick={stop}
            aria-label={`Stop, ${who}`}
            className={cn(button, 'border bg-background')}
          >
            <SquareIcon aria-hidden className="size-3.5" /> Stop
          </button>
        )}
        <a
          href={`/#thread=${encodeURIComponent(card.threadId)}`}
          aria-label={`Open, ${who}`}
          className={cn(button, 'border bg-background')}
        >
          <ExternalLinkIcon aria-hidden className="size-4" /> Open
        </a>
      </div>
    </li>
  );
}

/**
 * Every agent of the signed-in user as a card, waiting ones first, with approve, decline
 * and stop on the cards that need them (bead mastra-chat-kit-0z6.5). A question is
 * answered in its thread. Statuses are announced without moving focus; only Waiting on
 * you, Failed and No signal are announced, several at once as one message.
 */
export function AgentMonitor({
  className,
  ...options
}: UseAgentMonitorOptions & { className?: string }) {
  const { cards, connected, announcement, now } = useAgentMonitor(options);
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
    <div className={cn('mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 sm:p-6', className)}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-semibold text-xl">Agents</h1>
          <p className="text-muted-foreground text-sm">
            {connected ? 'Live' : 'Connecting to the status feed…'}
          </p>
        </div>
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
      </header>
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
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {cards.map((card) => (
            <AgentCard key={card.threadId} card={card} now={now} still={still} onError={setError} />
          ))}
        </ul>
      )}
    </div>
  );
}
