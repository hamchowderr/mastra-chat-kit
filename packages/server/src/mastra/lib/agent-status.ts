import type { Agent } from '@mastra/core/agent';
import type { AgentController } from '@mastra/core/agent-controller';

// One current status per agent thread, for the agent monitor (bead mastra-chat-kit-0z6.1).
//
// The run outcome is Mastra's own: Agent.subscribeToThread({ withRunStatus: true }) sends
// a `thread-run-status` chunk for each run on the thread (success, failed, aborted,
// suspended, interrupted), and replays retained outcomes to a late subscriber, so a
// record rebuilt after a server restart still says the run was interrupted. Session
// events fill in what that chunk doesn't carry yet: when a run starts (`running`), what it
// waits on, the tool it is using, a helper it started, and why it failed or stopped.
//
// The status names and the `running` addition match Mastra PR #33774, which forwards the
// same statuses as a Session `run_status` event with the failure reason. When that ships,
// `watchThread` below becomes `session.subscribe(..., { withRunStatus: true })`.
//
// Checked against @mastra/core 1.91: Agent.subscribeToThread / AgentSubscribeToThreadOptions
// .withRunStatus and ThreadRunStatusChunk (agent/types.d.ts, stream/types.d.ts,
// docs-signals-thread-streams.md); AgentControllerEvent (agent-controller/types.d.ts);
// AgentController.onSessionCreated / onSessionDeleted.

type Session = Parameters<Parameters<AgentController['onSessionCreated']>[0]>[0];

/** Mastra's run statuses (ThreadRunStatusChunk, plus `running` as in Mastra PR #33774). */
export type RunStatus = 'running' | 'success' | 'failed' | 'aborted' | 'suspended' | 'interrupted';

export type AgentStatusRecord = {
  resourceId: string;
  threadId: string;
  /** The Session driving it: `me` for a main chat, `me::work:<id>` for a work thread. */
  sessionId: string;
  /** `idle` until a run has been seen on the thread. */
  status: RunStatus | 'idle';
  /** Epoch ms the status began. */
  since: number;
  /** Epoch ms the thread's newest run started; an approval in between doesn't change it. */
  startedAt?: number;
  runId?: string;
  /** For `suspended`: what the run waits on. */
  waitingOn?: 'approval' | 'question' | undefined;
  /** For `suspended`: the tool call it waits on, to approve or decline it from the monitor. */
  toolCallId?: string | undefined;
  /** For `failed` and `aborted`: why, as far as the events said. */
  reason?: string;
  /** The newest tool still running (none between tools), and how many the run has started. */
  tool?: string | undefined;
  toolCount: number;
  /** A helper (subagent) running for it, by agent type. */
  helper?: string | undefined;
  /** Epoch ms of the newest event or chunk seen for it. */
  lastSignalAt: number;
  /** While waiting: what it asks, in one line (the question, or the approval's main argument). */
  ask?: string | undefined;
  /** The thread's goal, when it has one (Mastra's durable objective record). */
  goal?: GoalView | undefined;
};

/** What the monitor needs of a goal (GoalObjectiveRecord / GoalEvaluationPayload). */
export type GoalView = {
  objective: string;
  status: 'active' | 'paused' | 'done';
  runsUsed: number;
  maxRuns?: number;
  pausedReason?: string;
};

type Listener = (record: AgentStatusRecord) => void;

type SubscribeToThread = (options: {
  resourceId: string;
  threadId: string;
  withRunStatus: true;
}) => Promise<{
  stream: AsyncIterable<{ type: string; runId?: string; payload?: unknown }>;
  unsubscribe: () => void;
}>;

export type AgentStatusOptions = {
  /** The controller's agent: its thread streams carry the run outcomes, its store the goals. */
  agent: { subscribeToThread: SubscribeToThread; getObjective: Agent['getObjective'] };
  now?: () => number;
  /** How often a waiting thread is checked for an answer. Default 500 ms. */
  answerCheckMs?: number;
};

type Watched = {
  session: Session;
  stopEvents: () => void;
  thread?: { key: string; stop: () => void };
  /** Tool calls started and not ended, by id, oldest first. */
  liveTools: Map<string, string>;
  /** The call the current thread waits on, seen parked on this Session. */
  parkedCall?: string | undefined;
  /** The helper working now, kept while another call waits. */
  helper?: string | undefined;
};

/** A running agent's activity is recorded at most this often, so a long reply isn't "quiet". */
const ACTIVITY_MS = 10_000;

function goalView(g: {
  objective: string;
  status: 'active' | 'paused' | 'done';
  runsUsed: number;
  maxRuns?: number | undefined;
  pausedReason?: string | undefined;
}): GoalView {
  return {
    objective: g.objective,
    status: g.status,
    runsUsed: g.runsUsed,
    ...(g.maxRuns !== undefined ? { maxRuns: g.maxRuns } : {}),
    ...(g.pausedReason ? { pausedReason: g.pausedReason } : {}),
  };
}

/** Argument names that say what a call does, most telling first. */
const ASK_KEYS = ['question', 'command', 'url', 'path', 'query', 'prompt', 'message', 'title'];

/**
 * One line saying what a waiting call asks: a question's text, or the approval's most
 * telling argument (`ls -la`, a URL, a path). The full arguments stay on the approval card.
 */
export function askLine(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const fields = value as Record<string, unknown>;
  const pick =
    ASK_KEYS.map((k) => fields[k]).find((v) => typeof v === 'string' && v.trim()) ??
    Object.values(fields).find((v) => typeof v === 'string' && v.trim());
  if (typeof pick !== 'string') return undefined;
  const line = pick.replace(/\s+/g, ' ').trim();
  return line.length > 400 ? `${line.slice(0, 399)}…` : line;
}

const key = (resourceId: string, threadId: string) => `${resourceId}\u0000${threadId}`;

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'The run failed.';
}

/**
 * Follow every Session on `controller` and keep one status record per thread. Returns
 * the records for a user, a change listener, and a stop function.
 */
export function trackAgentStatus(controller: AgentController, options: AgentStatusOptions) {
  const now = options.now ?? Date.now;
  const records = new Map<string, AgentStatusRecord>();
  const listeners = new Set<Listener>();
  /** Per Session id: its event listener and the thread stream it watches. */
  const watched = new Map<string, Watched>();

  function emit(record: AgentStatusRecord) {
    for (const listener of listeners) listener(record);
  }

  function update(
    resourceId: string,
    threadId: string,
    sessionId: string,
    change: Partial<AgentStatusRecord>,
  ) {
    const k = key(resourceId, threadId);
    const at = now();
    const prev = records.get(k) ?? {
      resourceId,
      threadId,
      sessionId,
      status: 'idle' as const,
      since: at,
      toolCount: 0,
      lastSignalAt: at,
    };
    const next: AgentStatusRecord = { ...prev, sessionId, ...change, lastSignalAt: at };
    if (change.status && change.status !== prev.status) next.since = at;
    // Details that belong to one status don't outlive it.
    if (next.status !== 'suspended') {
      delete next.waitingOn;
      delete next.toolCallId;
      delete next.ask;
    }
    if (next.status !== 'failed' && next.status !== 'aborted') delete next.reason;
    if (next.status !== 'running') delete next.helper;
    if (next.status !== 'running' && next.status !== 'suspended') delete next.tool;
    records.set(k, next);
    emit(next);
  }

  /**
   * Read the thread's goal from Mastra (the Session's agent's objective record,
   * docs-harness-goals.md) and keep it on the record. No record is made for no goal.
   */
  function readGoal(sessionId: string, resourceId: string, threadId: string) {
    if (!watched.has(sessionId)) return;
    // The goal store is the Mastra instance's, so the tracked agent can read any thread's
    // goal. Not controller.getCurrentAgent(): it re-wires the session's agent (memory,
    // pubsub), and calling it at a work thread's agent_end lost the thread's next reply.
    void Promise.resolve()
      .then(() => options.agent.getObjective({ threadId }))
      .then((record) => {
        const k = key(resourceId, threadId);
        if (!record && !records.get(k)?.goal) return;
        update(resourceId, threadId, sessionId, { goal: record ? goalView(record) : undefined });
      })
      .catch(() => undefined);
  }

  /** Watch a thread's stream for Mastra's run outcomes. */
  function watchThread(sessionId: string, resourceId: string, threadId: string) {
    const entry = watched.get(sessionId);
    if (!entry) return;
    const k = key(resourceId, threadId);
    if (entry.thread?.key === k) return;
    entry.thread?.stop();
    let stopped = false;
    let unsubscribe = () => {
      stopped = true;
    };
    entry.thread = { key: k, stop: () => unsubscribe() };
    readGoal(sessionId, resourceId, threadId);
    void options.agent
      .subscribeToThread({ resourceId, threadId, withRunStatus: true })
      .then(async (subscription) => {
        if (stopped) return subscription.unsubscribe();
        unsubscribe = () => subscription.unsubscribe();
        for await (const chunk of subscription.stream) {
          if (chunk.type !== 'thread-run-status') continue;
          const status = (chunk.payload as { status?: RunStatus } | undefined)?.status;
          if (!status) continue;
          const prev = records.get(k);
          // A replayed outcome for an older run never overrides a newer run's status.
          if (
            prev?.runId &&
            chunk.runId &&
            prev.runId !== chunk.runId &&
            prev.status === 'running'
          ) {
            continue;
          }
          update(resourceId, threadId, sessionId, {
            status,
            ...(chunk.runId ? { runId: chunk.runId } : {}),
            ...(status === 'interrupted' ? { reason: 'The server restarted during the run.' } : {}),
          });
        }
      })
      .catch(() => undefined);
  }

  /**
   * Put a waiting thread back to `running` once its approval or question is answered.
   * Mastra sends no event for the answer itself and no new `agent_start` (core 1.91): the
   * next one is the tool's `tool_end`, which for a slow command is minutes later. The
   * Session's display state drops the parked call at once, so that is what is read.
   */
  function checkAnswered(entry: Watched) {
    const { session, parkedCall } = entry;
    const threadId = session.thread.getId();
    if (!parkedCall || !threadId) return;
    const resourceId = session.identity.getResourceId();
    const record = records.get(key(resourceId, threadId));
    if (record?.status !== 'suspended' || record.toolCallId !== parkedCall) return;
    const { pendingApprovals, pendingSuspensions } = session.displayState.get();
    const suspensions = [...pendingSuspensions.values()];
    if (
      pendingApprovals.has(parkedCall) ||
      suspensions.some((call) => call.toolCallId === parkedCall)
    ) {
      return;
    }
    const sessionId = session.identity.getId();
    // Several calls can wait at once: answering one leaves the next.
    const approval = [...pendingApprovals.values()].at(-1);
    const question = suspensions.at(-1);
    const next = approval ?? question;
    entry.parkedCall = next?.toolCallId;
    if (next) {
      update(resourceId, threadId, sessionId, {
        waitingOn: approval ? 'approval' : 'question',
        tool: next.toolName,
        toolCallId: next.toolCallId,
        ask: (approval ? undefined : askLine(question?.suspendPayload)) ?? askLine(next.args),
      });
      return;
    }
    update(resourceId, threadId, sessionId, {
      status: 'running',
      tool: [...entry.liveTools.values()].at(-1),
      helper: entry.helper,
    });
  }

  const answerCheck = setInterval(() => {
    for (const entry of watched.values()) if (entry.parkedCall) checkAnswered(entry);
  }, options.answerCheckMs ?? 500);
  (answerCheck as { unref?: () => void }).unref?.();

  function follow(session: Session) {
    const sessionId = session.identity.getId();
    const resourceId = session.identity.getResourceId();
    watched.get(sessionId)?.stopEvents();
    watched.get(sessionId)?.thread?.stop();
    const entry: Watched = {
      session,
      stopEvents: () => undefined,
      liveTools: new Map(),
    };
    watched.set(sessionId, entry);

    const current = () => session.thread.getId();
    const on = (change: Partial<AgentStatusRecord>) => {
      const threadId = current();
      if (threadId) update(resourceId, threadId, sessionId, change);
    };

    entry.stopEvents = session.subscribe((event) => {
      const threadId = current();
      if (threadId) watchThread(sessionId, resourceId, threadId);
      switch (event.type) {
        case 'thread_changed':
        case 'thread_created':
          // The display state now describes another thread, so it can't say this was answered.
          entry.parkedCall = undefined;
          entry.liveTools.clear();
          entry.helper = undefined;
          return;
        case 'agent_start':
          entry.liveTools.clear();
          entry.helper = undefined;
          return on({ status: 'running', toolCount: 0, startedAt: now() });
        case 'tool_start': {
          const prev = threadId ? records.get(key(resourceId, threadId)) : undefined;
          entry.liveTools.set(event.toolCallId, event.toolName);
          return on({ tool: event.toolName, toolCount: (prev?.toolCount ?? 0) + 1 });
        }
        case 'tool_end': {
          entry.liveTools.delete(event.toolCallId);
          const prev = threadId ? records.get(key(resourceId, threadId)) : undefined;
          if (prev?.status === 'suspended') {
            if (prev.toolCallId !== event.toolCallId) return;
            // Its display state has dropped the call by now, whichever way it was answered.
            entry.parkedCall = event.toolCallId;
            return checkAnswered(entry);
          }
          return on({ tool: [...entry.liveTools.values()].at(-1) });
        }
        case 'message_start':
        case 'message_update':
        case 'message_end':
        case 'tool_update':
        case 'tool_input_delta':
        case 'shell_output':
        case 'subagent_text_delta':
        case 'subagent_tool_start':
        case 'subagent_tool_end': {
          // Signs of life while it writes or a command prints.
          const prev = threadId ? records.get(key(resourceId, threadId)) : undefined;
          if (prev?.status === 'running' && now() - prev.lastSignalAt >= ACTIVITY_MS) on({});
          return;
        }
        case 'tool_approval_required':
          entry.parkedCall = event.toolCallId;
          return on({
            status: 'suspended',
            waitingOn: 'approval',
            tool: event.toolName,
            toolCallId: event.toolCallId,
            ask: askLine(event.args),
          });
        case 'tool_suspended':
          entry.parkedCall = event.toolCallId;
          return on({
            status: 'suspended',
            waitingOn: 'question',
            tool: event.toolName,
            toolCallId: event.toolCallId,
            ask: askLine(event.suspendPayload) ?? askLine(event.args),
          });
        case 'subagent_start':
          entry.helper = event.agentType;
          // Starting a helper is itself approved, and it starts before the next answer check.
          checkAnswered(entry);
          return on({ helper: event.agentType });
        case 'subagent_end':
          entry.helper = undefined;
          return on({ helper: undefined });
        case 'error':
          return on({ status: 'failed', reason: errorText(event.error) });
        case 'goal_evaluation':
          return on({
            goal: goalView({ ...event.payload, runsUsed: event.payload.iteration }),
          });
        case 'agent_end': {
          entry.liveTools.clear();
          entry.helper = undefined;
          if (event.reason !== 'suspended') entry.parkedCall = undefined;
          // A goal can change without an evaluation (resumed, raised budget): read it again.
          if (threadId) readGoal(sessionId, resourceId, threadId);
          if (event.reason === 'aborted') {
            return on({
              status: 'aborted',
              reason: event.abortReason ?? 'Stopped before it finished.',
            });
          }
          if (event.reason === 'error') {
            const prev = threadId ? records.get(key(resourceId, threadId)) : undefined;
            return on({ status: 'failed', reason: prev?.reason ?? 'The run failed.' });
          }
          if (event.reason === 'suspended') return on({ status: 'suspended' });
          return on({ status: 'success' });
        }
        default:
          return;
      }
    });
    const threadId = current();
    if (threadId) watchThread(sessionId, resourceId, threadId);
  }

  const stopCreated = controller.onSessionCreated((session) => follow(session));
  const stopDeleted = controller.onSessionDeleted((session) => {
    const id = session.identity.getId();
    const entry = watched.get(id);
    if (entry?.session !== session) return;
    entry.stopEvents();
    entry.thread?.stop();
    watched.delete(id);
    // The records stay: the monitor still shows how each thread last ended.
  });

  return {
    /** One user's records, newest first. */
    list(resourceId: string): AgentStatusRecord[] {
      return [...records.values()]
        .filter((r) => r.resourceId === resourceId)
        .sort((a, b) => b.lastSignalAt - a.lastSignalAt);
    },
    get(resourceId: string, threadId: string): AgentStatusRecord | undefined {
      return records.get(key(resourceId, threadId));
    },
    /** Called with each record that changes. Returns an unsubscribe. */
    onChange(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stop() {
      clearInterval(answerCheck);
      stopCreated();
      stopDeleted();
      for (const entry of watched.values()) {
        entry.stopEvents();
        entry.thread?.stop();
      }
      watched.clear();
      listeners.clear();
    },
  };
}

export type AgentStatusTracker = ReturnType<typeof trackAgentStatus>;
