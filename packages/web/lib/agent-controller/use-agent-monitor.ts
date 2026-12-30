'use client';

// The agent monitor's state (bead mastra-chat-kit-0z6.5): the server's live status feed
// (GET /agent-controller/monitor, server routes/monitor.ts) joined with the thread list for
// titles and queued work threads, turned into one card per agent. UI-free: a skin draws it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ThreadItem, useThreads } from './use-threads';

/** One thread's status record, as the server sends it (server lib/agent-status.ts). */
export type AgentStatusRecord = {
  resourceId: string;
  threadId: string;
  sessionId: string;
  status: 'idle' | 'running' | 'success' | 'failed' | 'aborted' | 'suspended' | 'interrupted';
  since: number;
  runId?: string;
  waitingOn?: 'approval' | 'question';
  toolCallId?: string;
  reason?: string;
  tool?: string;
  toolCount: number;
  helper?: string;
  lastSignalAt: number;
};

/** What a card says, in the order the epic numbers them. */
export type MonitorStatus =
  | 'queued'
  | 'working'
  | 'quiet'
  | 'needs-you'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'sleeping'
  | 'no-signal';

export const STATUS_LABEL: Record<MonitorStatus, string> = {
  queued: 'Queued',
  working: 'Working',
  quiet: 'Gone quiet',
  'needs-you': 'Waiting on you',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  sleeping: 'Sleeping',
  'no-signal': 'No signal',
};

/** Waiting agents first, then the ones that went wrong, then the rest. */
const ORDER: Record<MonitorStatus, number> = {
  'needs-you': 0,
  failed: 1,
  'no-signal': 2,
  quiet: 3,
  working: 4,
  queued: 5,
  stopped: 6,
  done: 7,
  sleeping: 8,
};

/** Only these are announced on their own (WCAG 4.1.3, without moving focus). */
const ANNOUNCED: ReadonlySet<MonitorStatus> = new Set(['needs-you', 'failed', 'no-signal']);

export type MonitorCard = {
  threadId: string;
  title: string;
  /** The agent's name: the specialist on a work thread, else "Chat". */
  agentName: string;
  /** A work thread runs on its own Session (`me::work:<id>`); a main chat on `me`. */
  work: boolean;
  status: MonitorStatus;
  /** Epoch ms the status began. */
  since: number;
  /** One line of detail. */
  detail?: string;
  tool?: string;
  helper?: string;
  waitingOn?: 'approval' | 'question';
  toolCallId?: string;
};

export type MonitorSettings = {
  /** A run with no signal for this long has gone quiet. Default 2 minutes. */
  quietMs?: number;
  /** The same while a tool runs, since tools can be slow. Default 10 minutes. */
  quietToolMs?: number;
};

export const DEFAULT_QUIET_MS = 2 * 60_000;
export const DEFAULT_QUIET_TOOL_MS = 10 * 60_000;

/** A record's status on a card, at time `now`, with the feed `connected` or not. */
export function cardStatus(
  record: AgentStatusRecord,
  now: number,
  connected: boolean,
  settings: MonitorSettings = {},
): MonitorStatus {
  if (!connected) return 'no-signal';
  switch (record.status) {
    case 'running': {
      const limit = record.tool
        ? (settings.quietToolMs ?? DEFAULT_QUIET_TOOL_MS)
        : (settings.quietMs ?? DEFAULT_QUIET_MS);
      return now - record.lastSignalAt > limit ? 'quiet' : 'working';
    }
    case 'suspended':
      return 'needs-you';
    case 'success':
      return 'done';
    case 'failed':
      return 'failed';
    case 'aborted':
    case 'interrupted':
      return 'stopped';
    default:
      return 'sleeping';
  }
}

function detailOf(record: AgentStatusRecord | undefined, thread: ThreadItem | undefined) {
  if (record?.status === 'suspended') {
    return record.waitingOn === 'question'
      ? 'Has a question for you. Answer it in the thread.'
      : `Wants to use ${record.tool ?? 'a tool'}.`;
  }
  if (record?.reason && record.status !== 'running') {
    return record.reason;
  }
  if (record?.status === 'running' && record.helper) return `Working with ${record.helper}.`;
  return thread?.latest;
}

/** Cards in display order: waiting first, then by most recent signal. */
export function buildCards(
  records: AgentStatusRecord[],
  threads: ThreadItem[],
  now: number,
  connected: boolean,
  settings: MonitorSettings = {},
): MonitorCard[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const cards = new Map<string, MonitorCard & { at: number }>();
  for (const record of records) {
    const thread = byId.get(record.threadId);
    const card: MonitorCard & { at: number } = {
      threadId: record.threadId,
      title: thread?.title || 'Untitled chat',
      agentName: thread?.agent?.name ?? 'Chat',
      work: record.sessionId.includes('::work:') || Boolean(thread?.parentThreadId),
      status: cardStatus(record, now, connected, settings),
      since: record.since,
      at: record.lastSignalAt,
    };
    const detail = detailOf(record, thread);
    if (detail) card.detail = detail;
    if (record.tool) card.tool = record.tool;
    if (record.helper) card.helper = record.helper;
    if (record.waitingOn) card.waitingOn = record.waitingOn;
    if (record.toolCallId) card.toolCallId = record.toolCallId;
    cards.set(record.threadId, card);
  }
  // A queued work thread has no Session yet, so only the thread list knows it.
  for (const thread of threads) {
    if (cards.has(thread.id) || thread.status !== 'queued' || thread.archived) continue;
    const at = Date.parse(thread.updatedAt) || now;
    cards.set(thread.id, {
      threadId: thread.id,
      title: thread.title || 'Untitled chat',
      agentName: thread.agent?.name ?? 'Chat',
      work: true,
      status: connected ? 'queued' : 'no-signal',
      since: at,
      at,
      ...(thread.latest ? { detail: thread.latest } : {}),
    });
  }
  return [...cards.values()]
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.at - a.at)
    .map(({ at: _at, ...card }) => card);
}

/**
 * What to announce for a change from `before` to `after`: only cards that newly need the
 * person, failed or lost signal, read together as one message.
 */
export function announcementFor(before: MonitorCard[], after: MonitorCard[]): string {
  const was = new Map(before.map((c) => [c.threadId, c.status]));
  const parts = after
    .filter((c) => ANNOUNCED.has(c.status) && was.get(c.threadId) !== c.status)
    .map((c) => `${c.agentName}, ${c.title}: ${STATUS_LABEL[c.status]}`);
  return parts.join('. ');
}

export type UseAgentMonitorOptions = MonitorSettings & {
  /** The feed URL (the web proxy's route). */
  url?: string;
};

/** The monitor's cards, live, plus an announcement for screen readers. */
export function useAgentMonitor(options: UseAgentMonitorOptions = {}) {
  const { url = '/api/agent-controller/monitor', quietMs, quietToolMs } = options;
  const [records, setRecords] = useState<Map<string, AgentStatusRecord>>(new Map());
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [refreshSignal, setRefreshSignal] = useState(0);
  const { threads } = useThreads({ refreshSignal });
  const known = useRef(new Set<string>());

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource(url);
    source.addEventListener('snapshot', (e) => {
      const data = JSON.parse((e as MessageEvent).data) as { records?: AgentStatusRecord[] };
      setRecords(new Map((data.records ?? []).map((r) => [r.threadId, r])));
      setConnected(true);
    });
    source.addEventListener('status', (e) => {
      const record = JSON.parse((e as MessageEvent).data) as AgentStatusRecord;
      setRecords((prev) => new Map(prev).set(record.threadId, record));
      setConnected(true);
      // A thread the list hasn't seen yet: fetch titles again.
      if (!known.current.has(record.threadId)) setRefreshSignal((n) => n + 1);
    });
    // EventSource reconnects by itself; until a new snapshot comes, nothing is certain.
    source.onerror = () => setConnected(false);
    return () => source.close();
  }, [url]);

  useEffect(() => {
    known.current = new Set(threads.map((t) => t.id));
  }, [threads]);

  // Gone quiet is a matter of time passing, so the cards are re-read on a clock.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const cards = useMemo(
    () =>
      buildCards([...records.values()], threads, now, connected, {
        ...(quietMs !== undefined ? { quietMs } : {}),
        ...(quietToolMs !== undefined ? { quietToolMs } : {}),
      }),
    [records, threads, now, connected, quietMs, quietToolMs],
  );

  const previous = useRef<MonitorCard[]>([]);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const message = announcementFor(previous.current, cards);
    previous.current = cards;
    if (message) setAnnouncement(message);
  }, [cards]);

  const refreshThreads = useCallback(() => setRefreshSignal((n) => n + 1), []);

  return { cards, connected, announcement, now, refreshThreads };
}
