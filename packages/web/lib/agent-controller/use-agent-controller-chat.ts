'use client';

import type { AgentControllerSubscription } from '@mastra/client-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type AgentControllerSession,
  controllerSession,
  failureReason,
  notTakenReason,
  SELF_SESSION,
  toMessageFile,
  turnContext,
  workSession,
} from './controller-session';
import {
  type AgentControllerGoal,
  type AgentControllerSchedule,
  type AgentControllerTranscript,
  approvalsState,
  emptyTranscript,
  uiMessagesToAgentController,
} from './events';
import { reduceAgentControllerEvent, reduceAgentControllerEvents } from './reduce';

export type AgentControllerStatus = 'ready' | 'streaming' | 'error';

type ControllerEvent = { type: string; [k: string]: unknown };

/** A tool call the agent finished: which tool, and whether it reported an error. */
export type AgentControllerToolEnd = { toolName: string; toolCallId: string; isError: boolean };

export type UseAgentControllerChatOptions = {
  /**
   * Called each time a tool call finishes, in a new turn or a resumed one. A host uses it
   * to react to what the agent changed, e.g. refresh its own page after a write.
   */
  onToolEnd?: (tool: AgentControllerToolEnd) => void;
  /**
   * Host fields read at send time and carried in every turn's and answer's request
   * context. The server accepts `webSearch`, `timeZone` and `connectorsOff`; the kit's
   * own values win over them.
   */
  extra?: (() => Record<string, unknown> | undefined) | undefined;
};

/**
 * The browser's IANA time zone (e.g. `America/New_York`), sent with each turn so the
 * agent knows today's date where the user is. Undefined if the runtime can't say.
 */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The user's own Session, created once per page (get-or-create on the server, so a
 * reload resumes it). The goal and memory panels read it before any turn.
 */
let ownSession: Promise<unknown> | null = null;
function startOwnSession(): Promise<unknown> {
  const started =
    ownSession ??
    controllerSession(SELF_SESSION)
      .create()
      .catch((err: unknown) => {
        ownSession = null;
        throw err;
      });
  ownSession = started;
  return started;
}

/**
 * The Agent Controller transport, mirroring `useChat`'s shape (`{ messages,
 * sendMessage, status }`), over Mastra's built-in AgentController routes and
 * @mastra/client-js (./controller-session).
 *
 * A view listens to its Session only while a turn it started (or a thread it opened)
 * is running: `subscribe()` before the message goes, `unsubscribe()` when the run ends.
 * Two views on one page (ProjectChat's main chat and its thread pane) then never fold
 * each other's events.
 */
export function useAgentControllerChat(options: UseAgentControllerChatOptions = {}) {
  const { onToolEnd, extra } = options;
  // The latest callbacks, so a host passing inline functions doesn't restart anything.
  const onToolEndRef = useRef(onToolEnd);
  onToolEndRef.current = onToolEnd;
  const extraRef = useRef(extra);
  extraRef.current = extra;
  // tool_end carries only the call id; tool_start names the tool.
  const toolNames = useRef(new Map<string, string>());
  const [transcript, setTranscript] = useState<AgentControllerTranscript>(emptyTranscript);
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  // True while a send is on its way (large attachments can take a while), so a second
  // click or Enter can't post the same message twice.
  const sendingRef = useRef(false);
  const [status, setStatus] = useState<AgentControllerStatus>('ready');
  // Recurring schedules the agent has set up (fetched, not folded from events —
  // schedule CRUD goes through the start/stop_schedule tools, so the panel refetches
  // when a run settles). Read-only in the UI.
  const [schedules, setSchedules] = useState<AgentControllerSchedule[]>([]);
  // The conversation shown, and whether it is a work thread (its own Session).
  const threadRef = useRef<string | null>(null);
  const workRef = useRef(false);
  // The thread the user's Session is bound to, as far as this view knows.
  const boundRef = useRef<string | null>(null);
  // Counts openThread calls (and resets), so a slow open never lands over a newer one.
  const openSeq = useRef(0);
  // Bumps whenever a turn completes so the conversation sidebar refetches (a new
  // thread appears / an existing one re-sorts to the top).
  const [refreshSignal, setRefreshSignal] = useState(0);
  // The live event subscription, while a run this view follows is going.
  const subscription = useRef<{ key: string; sub: AgentControllerSubscription } | null>(null);

  /** The Session this view drives now. */
  const sessionKey = useCallback(
    () => (workRef.current && threadRef.current ? workSession(threadRef.current) : SELF_SESSION),
    [],
  );

  // The host's fields, then the kit's own over them (the zone is always the browser's).
  const turnFields = useCallback(
    () => turnContext({ ...extraRef.current?.(), timeZone: browserTimeZone() }),
    [],
  );

  const unsubscribe = useCallback(() => {
    subscription.current?.sub.unsubscribe();
    subscription.current = null;
  }, []);

  // A view going away stops listening.
  useEffect(() => unsubscribe, [unsubscribe]);

  // Load any objective already set on the session's active thread (durable across a
  // reload within the server's lifetime). Live updates then arrive as `goal_evaluation`
  // events and fold onto this via the reducer.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await startOwnSession();
        const goal = (await controllerSession(SELF_SESSION).getGoal()) as
          | {
              objective?: string;
              maxRuns?: number;
              runsUsed?: number;
              status?: AgentControllerGoal['status'];
            }
          | undefined;
        if (cancelled || !goal?.objective) return;
        setTranscript((s) => ({
          ...s,
          goal: s.goal ?? {
            objective: goal.objective as string,
            maxRuns: goal.maxRuns,
            iteration: goal.runsUsed,
            status: goal.status,
          },
        }));
      } catch {
        // No session yet, or the server is unreachable: the goal card stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Hydrate the Memory panel with the facts OM has already distilled (resource-scoped,
  // so they apply across all of this user's chats). Called on mount and after switching/
  // resetting threads, so the panel shows learned memory on load instead of a bare empty
  // state — the live token windows still fill in from `om_status` on the next run.
  const refreshMemory = useCallback(async () => {
    try {
      await startOwnSession();
      const record = (await controllerSession(SELF_SESSION).getOMRecord()) as
        | { activeObservations?: string | null }
        | undefined;
      // Resource scope wraps each fact in a `<thread id="…">` attribution: show plain text.
      const observations =
        record?.activeObservations?.replace(/<\/?thread[^>]*>/g, '').trim() || null;
      if (!observations) return;
      setTranscript((s) => ({
        ...s,
        memory: {
          status: s.memory?.status ?? null,
          activity: s.memory?.activity ?? [],
          observations: s.memory?.observations ?? observations,
        },
      }));
    } catch {
      // The panel just stays in its empty state if the server is unreachable.
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only hydration
  useEffect(() => {
    refreshMemory();
  }, []);

  // Load the agent's recurring schedules (the Schedules panel). Called on mount and
  // after each run settles, so a schedule the agent just created/paused shows up.
  const refreshSchedules = useCallback(async () => {
    try {
      const res = await fetch('/api/agent-controller/schedules', { cache: 'no-store' });
      const data = (await res.json()) as { schedules?: AgentControllerSchedule[] };
      setSchedules(Array.isArray(data.schedules) ? data.schedules : []);
    } catch {
      // The panel just shows its empty state if the server is unreachable.
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only hydration
  useEffect(() => {
    refreshSchedules();
  }, []);

  /**
   * An approval card's tool category ("Always allow") and the host's preview, which the
   * built-in stream doesn't carry. Folded in as a second `tool_approval_required`, which
   * replaces the card in place; a card already answered is left alone.
   */
  const decorateApproval = useCallback(async (event: ControllerEvent) => {
    try {
      const res = await fetch('/api/agent-controller/approval-info', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ toolName: event.toolName, args: event.args }),
      });
      if (!res.ok) return;
      const info = (await res.json()) as { category?: string | null; preview?: unknown };
      setTranscript((s) =>
        s.pendingApprovals.some((a) => a.toolCallId === event.toolCallId)
          ? reduceAgentControllerEvent(s, { ...event, ...info } as ControllerEvent)
          : s,
      );
    } catch {
      // The card shows the arguments alone.
    }
  }, []);

  /** A run this view followed is over: settle the chat and refresh what it may have changed. */
  const settle = useCallback(() => {
    unsubscribe();
    setStatus('ready');
    setTranscript((s) => reduceAgentControllerEvent(s, { type: '__done__' }));
    // A completed turn may have created a new thread (or bumped an existing one) — nudge
    // the sidebar to refetch. The turn may also have created or paused a schedule.
    setRefreshSignal((n) => n + 1);
    refreshSchedules();
  }, [unsubscribe, refreshSchedules]);

  /** Fold one event into the transcript, and tell the host when a tool call finishes. */
  const onEvent = useCallback(
    (event: ControllerEvent) => {
      const id = typeof event.toolCallId === 'string' ? event.toolCallId : '';
      if (event.type === 'tool_start' && id && typeof event.toolName === 'string') {
        toolNames.current.set(id, event.toolName);
      }
      if (event.type === 'tool_end' && id) {
        const toolName =
          (typeof event.toolName === 'string' && event.toolName) || toolNames.current.get(id) || '';
        toolNames.current.delete(id);
        onToolEndRef.current?.({ toolName, toolCallId: id, isError: event.isError === true });
      }
      setTranscript((s) => reduceAgentControllerEvent(s, event));
      if (event.type === 'tool_approval_required') void decorateApproval(event);
      if (event.type === 'error') {
        const message = (event.error as { message?: unknown } | undefined)?.message ?? event.error;
        setTranscript((s) => ({ ...s, error: typeof message === 'string' ? message : 'error' }));
      }
      // The run ended, or parked on a question (which ends it too).
      if (event.type === 'agent_end') settle();
    },
    [decorateApproval, settle],
  );

  /**
   * Listen to the Session `key` until the run ends. Resolves once the stream is open, so a
   * message sent after it can't race its own first events.
   */
  const listen = useCallback(
    async (key: string, session: AgentControllerSession) => {
      if (subscription.current?.key === key) return;
      unsubscribe();
      const sub = await session.subscribe({
        displayState: false,
        reconnect: true,
        onEvent: (event: unknown) => onEvent(event as ControllerEvent),
        onError: (err: unknown) => {
          if (subscription.current?.sub !== sub) return;
          subscription.current = null;
          setTranscript((s) => ({ ...s, error: failureReason(err) }));
          setStatus('error');
        },
      });
      subscription.current = { key, sub };
    },
    [onEvent, unsubscribe],
  );

  /**
   * The Session for the conversation shown, created (the user's own) or reopened (a work
   * thread's, which the server opens through /threads/:id/pending) as needed.
   */
  const openSession = useCallback(async (): Promise<AgentControllerSession> => {
    const key = sessionKey();
    const session = controllerSession(key);
    if (key === SELF_SESSION) {
      const created = await session.create();
      boundRef.current = created.threadId ?? null;
    } else if (threadRef.current) {
      // A work thread's Session is released while idle; this reopens it.
      await fetch(
        `/api/agent-controller/threads/${encodeURIComponent(threadRef.current)}/pending`,
        {
          cache: 'no-store',
        },
      );
    }
    return session;
  }, [sessionKey]);

  /**
   * Send a message. Resolves once the server has answered: `true` when it accepted the
   * turn (which then streams into the transcript on its own), `false` when it refused it
   * or could not be reached, with the reason in `transcript.error`.
   */
  const sendMessage = useCallback(
    async (
      text: string,
      opts?: {
        model?: string;
        webSearch?: boolean;
        /** Controller mode for this turn ('plan' | 'chat'); switched when it differs. */
        mode?: string;
        files?: Array<{ url: string; mediaType: string; filename?: string }>;
        /** Host fields for this turn's request context (see `extra`); the kit's own win. */
        extra?: Record<string, unknown>;
      },
    ): Promise<boolean> => {
      if (!text.trim() && !opts?.files?.length) {
        return false;
      }
      if (sendingRef.current) return false;
      sendingRef.current = true;
      // A question card the user left unanswered: Mastra parks its run until it is
      // answered or aborted, and a new message doesn't release it, so abort it first
      // (that settles it as declined) and drop the card.
      const unanswered = transcriptRef.current.pendingSuspension;
      // NOTE: no optimistic user message — the AgentController echoes the user turn as its
      // own `message_start`/`message_end` (role=user) at the start of the run. Adding
      // our own would render the user's message twice (different ids → both kept).
      setTranscript((s) => ({ ...s, error: null, done: false }));
      setStatus('streaming');
      try {
        const session = await openSession();
        const key = sessionKey();
        if (key === SELF_SESSION) {
          // Continue the conversation shown, or start a new one.
          if (!threadRef.current) {
            threadRef.current = (await session.createThread()).id;
          } else if (boundRef.current !== threadRef.current) {
            await session.switchThread(threadRef.current);
          }
          boundRef.current = threadRef.current;
          // A work thread keeps the mode it was started in (server lib/work-threads.ts).
          if (opts?.mode) await session.switchMode(opts.mode).catch(() => undefined);
        }
        setTranscript((s) =>
          reduceAgentControllerEvent(s, { type: '__thread__', threadId: threadRef.current }),
        );
        // An id the server doesn't list is refused there and the turn runs on the current model.
        if (opts?.model) await session.switchModel(opts.model).catch(() => undefined);
        if (unanswered) {
          await session.abort().catch(() => undefined);
          setTranscript((s) => ({ ...s, pendingSuspension: null }));
        }
        await listen(key, session);
        await session.sendMessage(
          {
            content: text,
            ...(opts?.files?.length ? { files: opts.files.map(toMessageFile) } : {}),
          },
          {
            requestContext: turnContext({
              ...extraRef.current?.(),
              ...opts?.extra,
              timeZone: browserTimeZone(),
              ...(opts?.webSearch !== undefined ? { webSearch: opts.webSearch } : {}),
            }),
          },
        );
        return true;
      } catch (err) {
        // Refused (a bad message, too large, signed out …): say why, and tell the caller,
        // so the composer can keep what was typed and attached.
        unsubscribe();
        setTranscript((s) => ({ ...s, error: failureReason(err) }));
        setStatus('error');
        return false;
      } finally {
        sendingRef.current = false;
      }
    },
    [listen, openSession, unsubscribe, sessionKey],
  );

  /**
   * Resolve a parked tool-approval gate. The run continues on the subscription that
   * delivered the gate, so this just sends the decision.
   *
   * The gate is named by its `toolCallId` (the first pending approval's unless one is
   * given). Resolves `true` when the server took the decision and `false` when there was
   * nothing to answer or it refused, with the reason in `transcript.error`. Either way an
   * answered gate's card goes. A refusal for a gate this client already answered (a
   * double click) is not an error.
   */
  const answeredApprovals = useRef(new Set<string>());
  const pendingApprovalId = transcript.pendingApproval?.toolCallId;
  const approve = useCallback(
    async (
      decision: 'approve' | 'decline' | 'always_allow_category',
      toolCallId: string | undefined = pendingApprovalId,
    ): Promise<boolean> => {
      if (!toolCallId) return false;
      const dropCard = (error?: string) =>
        setTranscript((s) => ({
          ...s,
          ...approvalsState(s.pendingApprovals.filter((a) => a.toolCallId !== toolCallId)),
          ...(error !== undefined ? { error } : {}),
        }));
      try {
        const session = controllerSession(sessionKey());
        // An approval found on reload (a work thread's) is followed from here on.
        await listen(sessionKey(), session);
        const ack = (await session.approveTool(toolCallId, decision !== 'decline', {
          ...(decision === 'always_allow_category' ? { alwaysAllowCategory: true } : {}),
          requestContext: turnFields(),
        })) as { ok: boolean; reason?: string };
        if (ack.ok) {
          answeredApprovals.current.add(toolCallId);
          dropCard();
          return true;
        }
        if (answeredApprovals.current.has(toolCallId)) dropCard();
        else dropCard(notTakenReason(ack.reason));
        return false;
      } catch (err) {
        setTranscript((s) => ({ ...s, error: failureReason(err) }));
        return false;
      }
    },
    [pendingApprovalId, listen, sessionKey, turnFields],
  );

  /**
   * Resume a parked suspension. A suspending tool ENDS the run, so the view stopped
   * listening; it listens again before the answer goes and follows the resumed run.
   * The pending prompt is cleared optimistically so it closes at once.
   */
  const resume = useCallback(
    async (toolCallId: string | undefined, resumeData: unknown) => {
      if (!toolCallId) return;
      setTranscript((s) => ({
        ...s,
        pendingSuspension: null,
        pendingPlan: null,
        error: null,
        done: false,
      }));
      setStatus('streaming');
      try {
        const session = controllerSession(sessionKey());
        await listen(sessionKey(), session);
        const ack = (await session.respondToToolSuspension(toolCallId, resumeData, {
          requestContext: turnFields(),
        })) as { ok: boolean; reason?: string };
        if (!ack.ok) throw new Error(notTakenReason(ack.reason ?? 'no_pending_suspension'));
      } catch (err) {
        unsubscribe();
        setTranscript((s) => ({ ...s, error: failureReason(err) }));
        setStatus('error');
      }
    },
    [listen, unsubscribe, turnFields, sessionKey],
  );

  /**
   * Answer a parked `ask_user` suspension. `answer` is a string (free-text / single
   * choice) or a string[] of chosen labels (multi-select).
   */
  const answerQuestion = useCallback(
    (answer: string | string[], toolCallId?: string) =>
      resume(toolCallId ?? transcriptRef.current.pendingSuspension?.toolCallId, answer),
    [resume],
  );

  /**
   * Decide a submitted plan (`submit_plan`). Approving resumes the agent on the plan —
   * and, in Plan mode, switches the session to Chat, which arrives as `mode_changed`.
   * Rejecting resumes it with the rejection (and optional feedback to revise by).
   */
  const respondToPlan = useCallback(
    (action: 'approved' | 'rejected', feedback?: string) =>
      resume(transcriptRef.current.pendingPlan?.toolCallId, {
        action,
        ...(feedback ? { feedback } : {}),
      }),
    [resume],
  );

  /** Clear the workbench Terminal scrollback (the shell buffer is cumulative). */
  const clearTerminal = useCallback(() => {
    setTranscript((s) => ({ ...s, terminal: { ...s.terminal, output: '' } }));
  }, []);

  /**
   * Load a past conversation into the view. Fetches its messages (text-only
   * restore) and seeds a fresh transcript; follow-up turns continue this thread.
   *
   * A work thread (one the agent started with `start_thread`) can be running or parked
   * on an approval or a question while nobody watches it: what it waits on comes from
   * `/threads/:id/pending` and folds in as the live events would, and a running one is
   * followed live. Resolves to whether its run is still going.
   */
  const openThread = useCallback(
    async (threadId: string): Promise<{ running: boolean; stale: boolean }> => {
      const id = encodeURIComponent(threadId);
      // Only the latest open applies: an earlier one that resolves late is dropped.
      const seq = ++openSeq.current;
      const stale = () => seq !== openSeq.current;
      unsubscribe();
      let running = false;
      try {
        const [res, pending] = await Promise.all([
          fetch(`/api/agent-controller/threads/${id}/messages`, { cache: 'no-store' }),
          fetch(`/api/agent-controller/threads/${id}/pending`, { cache: 'no-store' }).then(
            async (r) =>
              r.ok
                ? ((await r.json()) as {
                    work?: boolean;
                    running?: boolean;
                    events?: ControllerEvent[];
                  })
                : {},
            () => ({}) as { work?: boolean; running?: boolean; events?: ControllerEvent[] },
          ),
        ]);
        const data = (await res.json()) as {
          messages?: Array<{
            id: string;
            role: string;
            parts?: Array<{ type: string; text?: string }>;
          }>;
        };
        if (stale()) return { running: false, stale: true };
        running = pending.running === true;
        threadRef.current = threadId;
        workRef.current = pending.work === true;
        setStatus(running ? 'streaming' : 'ready');
        setTranscript(
          reduceAgentControllerEvents(
            {
              ...emptyTranscript(),
              threadId,
              messages: uiMessagesToAgentController(data.messages ?? []),
            },
            pending.events ?? [],
          ),
        );
        // A run going now streams in live from here.
        if (running) {
          const key = sessionKey();
          await listen(key, controllerSession(key)).catch(() => setStatus('ready'));
        }
      } catch {
        if (stale()) return { running: false, stale: true };
        threadRef.current = threadId;
        workRef.current = false;
        setTranscript({ ...emptyTranscript(), threadId });
      }
      // Re-hydrate the learned OM facts (resource-scoped) onto the fresh transcript.
      refreshMemory();
      return { running, stale: false };
    },
    [refreshMemory, listen, unsubscribe, sessionKey],
  );

  /** Clear the transcript and start a brand-new conversation (the next send makes a thread). */
  const reset = useCallback(() => {
    openSeq.current++;
    unsubscribe();
    threadRef.current = null;
    workRef.current = false;
    setStatus('ready');
    setTranscript(emptyTranscript());
    // OM facts are resource-scoped, so they still apply in a brand-new chat.
    refreshMemory();
  }, [refreshMemory, unsubscribe]);

  /**
   * Stops the turn streaming now: the server aborts the run, and the view stops
   * listening; what the run had already said and done stays. The chat settles as at a
   * turn's normal end: approval cards and running tools go. A no-op when nothing is
   * streaming here.
   */
  const stop = useCallback(() => {
    if (!subscription.current) return;
    void controllerSession(sessionKey())
      .abort()
      .catch(() => undefined);
    settle();
  }, [settle, sessionKey]);

  /** Clear the active thread's objective (the agent stops goal-driven looping). */
  const clearGoal = useCallback(async () => {
    setTranscript((s) => ({ ...s, goal: null }));
    try {
      await controllerSession(SELF_SESSION).clearGoal();
    } catch {
      // The optimistic clear stands even if the server call fails.
    }
  }, []);

  return {
    transcript,
    status,
    sendMessage,
    /** Stop the turn streaming now (the Stop button). */
    stop,
    approve,
    /** Answer a parked `ask_user` prompt (string, or string[] for multi-select). */
    answerQuestion,
    /** The current `ask_user` prompt awaiting an answer (null when none). */
    pendingSuspension: transcript.pendingSuspension,
    /** Approve or reject the submitted plan awaiting a decision. */
    respondToPlan,
    /** The submitted plan awaiting Approve / Reject (null when none). */
    pendingPlan: transcript.pendingPlan,
    /** The controller mode the last `mode_changed` reported (null before any switch). */
    activeMode: transcript.activeMode,
    clearTerminal,
    openThread,
    reset,
    /** The current goal-run state (null when no objective is set). Set by the agent's own
     *  `setGoal` tool and updated by `goal_evaluation` events; the UI only reads it. */
    goal: transcript.goal,
    /** Clear the active objective (backs the goal card's dismiss control). */
    clearGoal,
    /** Observational-Memory state (token windows + activity), folded from `om_*`. */
    memory: transcript.memory,
    /** The agent's recurring schedules (read-only; refetched when a run settles). */
    schedules,
    /** Force a refetch of the schedules list (e.g. after the schedules tab opens). */
    refreshSchedules,
    /** The active conversation id (null before the first turn / after reset). */
    activeThreadId: transcript.threadId,
    /** Increments when a turn completes — drives the sidebar refetch. */
    refreshSignal,
  };
}

/** The shared controller transport, lifted to the shell so chat + workbench panel drive one session. */
export type UseAgentControllerChat = ReturnType<typeof useAgentControllerChat>;
