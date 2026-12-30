'use client';

// The agent monitor's state (bead mastra-chat-kit-0z6.5): the server's live status feed
// (GET /agent-controller/monitor, server routes/monitor.ts) joined with the thread list for
// titles and queued work threads, turned into one card per agent. UI-free: a skin draws it.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type CommandSystem, toolMark } from './tool-marks';
import { type ThreadItem, useThreads, type WorkThreadStatus } from './use-threads';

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
  /** While waiting: what it asks, in one line. */
  ask?: string;
  reason?: string;
  tool?: string;
  toolCount: number;
  helper?: string;
  lastSignalAt: number;
  /** The thread's goal, when it has one (Mastra's objective record). */
  goal?: {
    objective: string;
    status: 'active' | 'paused' | 'done';
    runsUsed: number;
    maxRuns?: number;
    pausedReason?: string;
  };
};

/** A schedule as the server lists it (server lib/schedule-view.ts), as far as the monitor needs. */
export type MonitorSchedule = {
  id: string;
  status: 'active' | 'paused' | 'completed';
  prompt: string;
  cron: string;
  name?: string;
  threadId?: string;
};

/** What a Paused card has on hold, and what its Resume button resumes. */
export type PausedWork =
  | { kind: 'goal'; objective: string; runsUsed: number; maxRuns?: number; reason?: string }
  | { kind: 'schedule'; scheduleId: string; name: string; cron: string };

/** What a card says, in the order the epic numbers them. */
export type MonitorStatus =
  | 'queued'
  | 'working'
  | 'paused'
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
  paused: 'Paused',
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
  paused: 5,
  queued: 6,
  stopped: 7,
  done: 8,
  sleeping: 9,
};

/** A work thread's stored status (lib/work-threads.ts), for a thread with no live record. */
const STORED_STATUS: Record<WorkThreadStatus, MonitorStatus> = {
  queued: 'queued',
  working: 'working',
  needs_you: 'needs-you',
  done: 'done',
  failed: 'failed',
  stopped: 'stopped',
};

/** Only these are announced on their own (WCAG 4.1.3, without moving focus). */
const ANNOUNCED: ReadonlySet<MonitorStatus> = new Set(['needs-you', 'failed', 'no-signal']);

export type MonitorCard = {
  threadId: string;
  title: string;
  /** The agent's name: the specialist on a work thread, else "Chat". */
  agentName: string;
  /** The agent's id (`chat` for the main chat): a skin picks its look by it. */
  agentId: string;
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
  /** While waiting: what it asks, in one line (the question, or the command, URL or path). */
  ask?: string;
  /** For `paused`: the goal or schedule on hold. */
  paused?: PausedWork;
};

export type MonitorSettings = {
  /** A run with no signal for this long has gone quiet. Default 2 minutes. */
  quietMs?: number;
  /** The same while a tool runs, since tools can be slow. Default 10 minutes. */
  quietToolMs?: number;
};

export const DEFAULT_QUIET_MS = 2 * 60_000;
export const DEFAULT_QUIET_TOOL_MS = 10 * 60_000;

/** The server's heartbeat interval until a snapshot states it (server routes/monitor.ts). */
const DEFAULT_HEARTBEAT_MS = 15_000;
/** Silence for this many heartbeats means the feed is lost. */
const MISSED_HEARTBEATS = 2.5;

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
    if (record.waitingOn === 'question') {
      return record.ask
        ? `Asks you: ${record.ask}`
        : 'Has a question for you. Answer it in the thread.';
    }
    return approvalLine(record.tool, record.ask);
  }
  if (record?.reason && record.status !== 'running') {
    return record.reason;
  }
  if (record?.status === 'running' && record.helper) return `Working with ${record.helper}.`;
  return thread?.latest;
}

/**
 * What an approval asks, in plain words: the tool's plain name ("running a command") and
 * then what exactly ("pnpm run deploy --prod"), so the user can decide from the row.
 */
export function approvalLine(tool: string | undefined, ask: string | undefined): string {
  const mark = toolMark(tool);
  const what =
    mark.kind === 'icon' && mark.icon === 'wrench'
      ? `using ${tool ?? 'a tool'}`
      : mark.label.charAt(0).toLowerCase() + mark.label.slice(1);
  return ask ? `Needs your OK for ${what}: ${ask}` : `Needs your OK for ${what}.`;
}

/** Statuses a goal or schedule on hold may turn into Paused: the agent is not doing anything. */
const AT_REST: ReadonlySet<MonitorStatus> = new Set(['done', 'stopped', 'sleeping']);

/**
 * What a thread has on hold (the Paused design, bead mastra-chat-kit-0z6): a paused goal,
 * or schedules that are all paused. A running, waiting or failed agent is never Paused.
 */
export function pausedWork(
  record: Pick<AgentStatusRecord, 'goal'> | undefined,
  schedules: MonitorSchedule[],
): PausedWork | undefined {
  const goal = record?.goal;
  if (goal?.status === 'paused') {
    return {
      kind: 'goal',
      objective: goal.objective,
      runsUsed: goal.runsUsed,
      ...(goal.maxRuns !== undefined ? { maxRuns: goal.maxRuns } : {}),
      ...(goal.pausedReason ? { reason: goal.pausedReason } : {}),
    };
  }
  const live = schedules.filter((s) => s.status !== 'completed');
  const first = live[0];
  if (first && live.every((s) => s.status === 'paused')) {
    return {
      kind: 'schedule',
      scheduleId: first.id,
      name: first.name || first.prompt,
      cron: first.cron,
    };
  }
  return undefined;
}

/** Cards in display order: waiting first, then by most recent signal. */
export function buildCards(
  records: AgentStatusRecord[],
  threads: ThreadItem[],
  now: number,
  connected: boolean,
  settings: MonitorSettings = {},
  schedules: MonitorSchedule[] = [],
): MonitorCard[] {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const schedulesOf = (threadId: string) => schedules.filter((s) => s.threadId === threadId);
  const cards = new Map<string, MonitorCard & { at: number }>();
  for (const record of records) {
    const thread = byId.get(record.threadId);
    const card: MonitorCard & { at: number } = {
      threadId: record.threadId,
      title: thread?.title || 'Untitled chat',
      agentName: thread?.agent?.name ?? 'Chat',
      agentId: thread?.agent?.id ?? 'chat',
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
    if (record.ask && record.status === 'suspended') card.ask = record.ask;
    const paused = AT_REST.has(card.status)
      ? pausedWork(record, schedulesOf(record.threadId))
      : undefined;
    if (paused) {
      card.status = 'paused';
      card.paused = paused;
    }
    cards.set(record.threadId, card);
  }
  // A work thread with no live record (queued, so no Session yet, or one this server
  // process never saw run, such as after a restart) shows the status the thread itself
  // stores. The server keeps that true across restarts: lib/work-threads.ts recover()
  // marks a thread left working or waiting by a dead process as stopped.
  for (const thread of threads) {
    if (cards.has(thread.id) || !thread.status || thread.archived) continue;
    const at = Date.parse(thread.updatedAt) || now;
    cards.set(thread.id, {
      threadId: thread.id,
      title: thread.title || 'Untitled chat',
      agentName: thread.agent?.name ?? 'Chat',
      agentId: thread.agent?.id ?? 'chat',
      work: true,
      status: connected ? STORED_STATUS[thread.status] : 'no-signal',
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
  const [system, setSystem] = useState<CommandSystem>();
  const [now, setNow] = useState(() => Date.now());
  const [refreshSignal, setRefreshSignal] = useState(0);
  const { threads } = useThreads({ refreshSignal });
  const known = useRef(new Set<string>());
  const [schedules, setSchedules] = useState<MonitorSchedule[]>([]);

  // Schedules decide whether an idle agent is Paused. They change rarely: read them when
  // the thread list is read, and once a minute.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSignal is the re-read trigger
  useEffect(() => {
    let live = true;
    const read = () =>
      fetch('/api/agent-controller/schedules', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : { schedules: [] }))
        .then((data: { schedules?: MonitorSchedule[] }) => {
          if (live) setSchedules(data.schedules ?? []);
        })
        .catch(() => undefined);
    void read();
    const id = setInterval(read, 60_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [refreshSignal]);

  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let source: EventSource;
    let silence: ReturnType<typeof setTimeout>;
    let limit = DEFAULT_HEARTBEAT_MS * MISSED_HEARTBEATS;
    // A dead connection often raises no error, it only goes silent. After missed heartbeats
    // nothing is certain: say so, and open a new connection, which starts with a snapshot.
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        setConnected(false);
        source.close();
        open();
      }, limit);
    };
    const open = () => {
      const current = new EventSource(url);
      source = current;
      heard();
      current.addEventListener('snapshot', (e) => {
        const data = JSON.parse((e as MessageEvent).data) as {
          records?: AgentStatusRecord[];
          heartbeatMs?: number;
          system?: CommandSystem;
        };
        if (data.heartbeatMs) limit = data.heartbeatMs * MISSED_HEARTBEATS;
        heard();
        setSystem(data.system);
        setRecords(new Map((data.records ?? []).map((r) => [r.threadId, r])));
        setConnected(true);
      });
      current.addEventListener('heartbeat', heard);
      current.addEventListener('status', (e) => {
        const record = JSON.parse((e as MessageEvent).data) as AgentStatusRecord;
        heard();
        setRecords((prev) => new Map(prev).set(record.threadId, record));
        // A thread the list hasn't seen yet: fetch titles again.
        if (!known.current.has(record.threadId)) setRefreshSignal((n) => n + 1);
      });
      // EventSource reconnects by itself; until a new snapshot comes, nothing is certain.
      current.onerror = () => setConnected(false);
    };
    open();
    return () => {
      clearTimeout(silence);
      source.close();
    };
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
      buildCards(
        [...records.values()],
        threads,
        now,
        connected,
        {
          ...(quietMs !== undefined ? { quietMs } : {}),
          ...(quietToolMs !== undefined ? { quietToolMs } : {}),
        },
        schedules,
      ),
    [records, threads, now, connected, quietMs, quietToolMs, schedules],
  );

  const previous = useRef<MonitorCard[]>([]);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    const message = announcementFor(previous.current, cards);
    previous.current = cards;
    if (message) setAnnouncement(message);
  }, [cards]);

  const refreshThreads = useCallback(() => setRefreshSignal((n) => n + 1), []);

  return { cards, connected, system, announcement, now, refreshThreads, refreshSignal };
}
