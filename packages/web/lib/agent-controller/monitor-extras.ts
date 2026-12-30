'use client';

// The agent monitor's extras (docs/agent-monitor.md, "Gaps still open"): a finished
// thread stays marked unread until it is opened, a count line for the header and the
// tab title, what each thread has used so far, and an alert when something needs the
// user while the tab is hidden. UI-free: a skin draws them.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MonitorCard, MonitorStatus } from './use-agent-monitor';

// ── Unread ───────────────────────────────────────────────────────────────────

const SEEN_KEY = 'chat-kit:monitor-seen';
const SEEN_EVENT = 'chat-kit:monitor-seen';

/** Statuses whose result the user may not have looked at yet. */
const UNREAD_STATUSES: ReadonlySet<MonitorStatus> = new Set(['done', 'failed']);

function readSeen(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Record that the user looked at a thread now. The chat calls it when a thread opens and
 * the monitor's Open calls it, so a finished row stops showing as unread.
 */
export function markThreadSeen(threadId: string, at = Date.now()) {
  if (typeof localStorage === 'undefined') return;
  const seen = readSeen();
  seen[threadId] = at;
  // Keep the newest 500, so the record can't grow without end.
  const kept = Object.entries(seen)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 500);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* storage full or blocked: the row just stays unread */
  }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

/** Whether a card's result is new to the user: finished after they last opened it. */
export function isUnread(card: Pick<MonitorCard, 'status' | 'since'>, seenAt?: number): boolean {
  return UNREAD_STATUSES.has(card.status) && (seenAt === undefined || seenAt < card.since);
}

/** When the user last opened each thread, kept in step across tabs. */
export function useSeen(): Record<string, number> {
  const [seen, setSeen] = useState<Record<string, number>>({});
  useEffect(() => {
    const read = () => setSeen(readSeen());
    read();
    const onStorage = (e: StorageEvent) => {
      if (e.key === SEEN_KEY) read();
    };
    window.addEventListener(SEEN_EVENT, read);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(SEEN_EVENT, read);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return seen;
}

// ── Counts ───────────────────────────────────────────────────────────────────

/** The counts worth a glance, most urgent first; the rest are left out. */
const COUNTED: ReadonlyArray<[MonitorStatus, string]> = [
  ['needs-you', 'need you'],
  ['failed', 'failed'],
  ['no-signal', 'no signal'],
  ['working', 'working'],
  ['quiet', 'gone quiet'],
  ['paused', 'paused'],
  ['queued', 'queued'],
];

/** One count for the header: a status (or unread) and how many. */
export type SummaryCount = { key: MonitorStatus | 'unread'; count: number; label: string };

/** The counts worth a glance, most urgent first, for a skin to draw with its status icons. */
export function summaryCounts(cards: MonitorCard[], unread = 0): SummaryCount[] {
  const out: SummaryCount[] = [];
  for (const [status, label] of COUNTED) {
    const n = cards.filter((c) => c.status === status).length;
    if (n)
      out.push({
        key: status,
        count: n,
        label: n === 1 && status === 'needs-you' ? 'needs you' : label,
      });
  }
  if (unread) out.push({ key: 'unread', count: unread, label: 'unread' });
  return out;
}

/**
 * "1 needs you · 3 working · 2 unread": counts first, so the line survives a glance or a
 * narrow tab title. Empty when nothing is going on.
 */
export function summaryLine(cards: MonitorCard[], unread = 0): string {
  return summaryCounts(cards, unread)
    .map((c) => `${c.count} ${c.label}`)
    .join(' · ');
}

/** Puts the count of agents waiting on the user in the tab title while the page is open. */
export function useTitleCount(waiting: number, base = 'Agents') {
  useEffect(() => {
    const before = document.title;
    document.title = waiting ? `(${waiting}) ${base}` : base;
    return () => {
      document.title = before;
    };
  }, [waiting, base]);
}

// ── Cost ─────────────────────────────────────────────────────────────────────

/** What a thread has used so far (server routes/monitor.ts). */
export type ThreadCost = { tokens: number; cost?: number; unit?: string };

/** Tokens and Mastra's estimated cost per thread, read with the thread list and each minute. */
export function useThreadCosts(
  refreshSignal: number,
  url = '/api/agent-controller/monitor/costs',
): Record<string, ThreadCost> {
  const [costs, setCosts] = useState<Record<string, ThreadCost>>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal is the re-read trigger
  useEffect(() => {
    let live = true;
    const read = () =>
      fetch(url, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : { costs: {} }))
        .then((data: { costs?: Record<string, ThreadCost> }) => {
          if (live) setCosts(data.costs ?? {});
        })
        .catch(() => undefined);
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [url, refreshSignal]);
  return costs;
}

/** "$0.42 · 12k tokens", or "12k tokens" when Mastra has no price for the model. */
export function costLine(cost: ThreadCost | undefined): string | undefined {
  if (!cost?.tokens) return undefined;
  const tokens =
    cost.tokens >= 1_000_000
      ? `${(cost.tokens / 1_000_000).toFixed(1)}M tokens`
      : cost.tokens >= 1000
        ? `${Math.round(cost.tokens / 1000)}k tokens`
        : `${cost.tokens} tokens`;
  if (cost.cost === undefined) return tokens;
  const unit = (cost.unit ?? 'usd').toLowerCase();
  const money =
    unit === 'usd'
      ? `$${cost.cost < 0.01 ? cost.cost.toFixed(4) : cost.cost.toFixed(2)}`
      : `${cost.cost.toFixed(4)} ${cost.unit}`;
  return `${money} · ${tokens}`;
}

// ── Alerts ───────────────────────────────────────────────────────────────────

const ALERT_KEY = 'chat-kit:monitor-alerts';

/** Only what needs the user raises an alert (the oversight-fatigue research). */
const ALERTED: ReadonlySet<MonitorStatus> = new Set(['needs-you', 'failed']);

export type AlertState = 'unsupported' | 'off' | 'on' | 'blocked';

/**
 * Browser notifications for the monitor, opt-in. One per change into Waiting on you or
 * Failed, only while the tab is hidden, tagged per thread so a repeat replaces rather than
 * stacks, and all closed when the user comes back to the tab.
 */
export function useMonitorAlerts(cards: MonitorCard[]) {
  const [state, setState] = useState<AlertState>('off');
  const shown = useRef(new Map<string, Notification>());
  const previous = useRef(new Map<string, MonitorStatus>());

  useEffect(() => {
    if (typeof Notification === 'undefined') return setState('unsupported');
    if (Notification.permission === 'denied') return setState('blocked');
    setState(
      Notification.permission === 'granted' && localStorage.getItem(ALERT_KEY) === 'on'
        ? 'on'
        : 'off',
    );
  }, []);

  const toggle = useCallback(async () => {
    if (typeof Notification === 'undefined') return;
    if (state === 'on') {
      localStorage.setItem(ALERT_KEY, 'off');
      return setState('off');
    }
    const permission =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission !== 'granted') return setState('blocked');
    localStorage.setItem(ALERT_KEY, 'on');
    setState('on');
  }, [state]);

  useEffect(() => {
    const was = previous.current;
    previous.current = new Map(cards.map((c) => [c.threadId, c.status]));
    if (state !== 'on' || !document.hidden) return;
    for (const card of cards) {
      if (!ALERTED.has(card.status) || was.get(card.threadId) === card.status) continue;
      // A first sight of the list (was is empty) is not a change.
      if (was.size === 0) continue;
      const title =
        card.status === 'needs-you'
          ? `${card.agentName} is waiting on you`
          : `${card.agentName} failed`;
      const body = [card.title, card.ask ?? card.detail].filter(Boolean).join(': ');
      try {
        const note = new Notification(title, { body, tag: `monitor:${card.threadId}` });
        note.onclick = () => {
          window.focus();
          note.close();
        };
        shown.current.set(card.threadId, note);
      } catch {
        /* a browser that only notifies from a service worker: no alert */
      }
    }
  }, [cards, state]);

  // Back on the tab: the alerts have done their job.
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) return;
      for (const note of shown.current.values()) note.close();
      shown.current.clear();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return { alerts: state, toggleAlerts: toggle };
}
