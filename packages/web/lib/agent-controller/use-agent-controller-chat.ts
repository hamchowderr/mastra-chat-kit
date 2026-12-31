'use client';

import { type AgentControllerSubscription, MastraClientError } from '@mastra/client-js';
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
  type AgentControllerTranscript,
  approvalsState,
  emptyTranscript,
  uiMessagesToAgentController,
} from './events';
import { firstSpeaker } from './group';
import { branchThread, browserTimeZone, fetchApprovalInfo, loadThread } from './kit-routes';
import { markThreadSeen } from './monitor-extras';
import { reduceAgentControllerEvent, reduceAgentControllerEvents } from './reduce';
import { mergeLoaded } from './reduce-helpers';
import { useWorkbenchPanels } from './workbench-panels';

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
  // The status as of the last render, for callbacks that must not be remade on each change.
  const statusRef = useRef(status);
  statusRef.current = status;
  // The conversation shown, and whether it is a work thread (its own Session).
  const threadRef = useRef<string | null>(null);
  const workRef = useRef(false);
  // A group thread (server lib/group-threads.ts): one message from the person can start
  // several runs in a row, one per member, so the view keeps listening between them.
  const groupRef = useRef(false);
  // The thread the user's Session is bound to, as far as this view knows.
  const boundRef = useRef<string | null>(null);
  // Counts openThread calls (and resets), so a slow open never lands over a newer one.
  const openSeq = useRef(0);
  // Bumps whenever a turn completes so the conversation sidebar refetches (a new
  // thread appears / an existing one re-sorts to the top).
  const [refreshSignal, setRefreshSignal] = useState(0);
  // The live event subscription, while a run this view follows is going.
  const subscription = useRef<{ key: string; sub: AgentControllerSubscription } | null>(null);

  // Counts the run starts and ends heard live, to tell a newer one from a loaded state.
  const heardRef = useRef(0);
  // The run followed was already going when this view opened its conversation.
  const joinedRef = useRef(false);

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

  const { schedules, refreshMemory, refreshSchedules } = useWorkbenchPanels(setTranscript);

  /**
   * An approval card's tool category ("Always allow") and the host's preview, which the
   * built-in stream doesn't carry. Folded in as a second `tool_approval_required`, which
   * replaces the card in place; a card already answered is left alone.
   */
  const decorateApproval = useCallback(async (event: ControllerEvent) => {
    try {
      const info = await fetchApprovalInfo(event.toolName, event.args);
      if (!info) return;
      setTranscript((s) =>
        s.pendingApprovals.some((a) => a.toolCallId === event.toolCallId)
          ? reduceAgentControllerEvent(s, { ...event, ...info } as ControllerEvent)
          : s,
      );
    } catch {
      // The card shows the arguments alone.
    }
  }, []);

  /** Read the open conversation again after a run, for what its stream didn't carry here. */
  const reload = useCallback(() => {
    const threadId = threadRef.current;
    if (!threadId) return;
    void loadThread(threadId)
      .then(({ data, pending }) => {
        if (threadRef.current !== threadId) return;
        const loaded = uiMessagesToAgentController(data.messages ?? []);
        setTranscript((s) => ({
          ...s,
          messages: mergeLoaded(s.messages, loaded),
          speakers: { ...s.speakers, ...(pending.speakers ?? {}) },
        }));
      })
      .catch(() => undefined);
  }, []);

  /**
   * A group member's run ended. The next member may start at once on the same Session, so
   * the stream stays open; the history is read again so every reply carries the member the
   * server recorded (a run that began before this view listened is filled in too).
   */
  const settleGroupRun = useCallback(() => {
    setStatus('ready');
    setTranscript((s) => reduceAgentControllerEvent(s, { type: '__done__' }));
    setRefreshSignal((n) => n + 1);
    reload();
  }, [reload]);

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
      if (event.type === 'agent_start' || event.type === 'agent_end') heardRef.current++;
      // The run ended, or parked on a question (which ends it too).
      if (event.type === 'agent_end') {
        if (groupRef.current) settleGroupRun();
        else settle();
        // The view joined this run midway: its first message may have begun before that.
        if (joinedRef.current) {
          joinedRef.current = false;
          if (!groupRef.current) reload();
        }
      }
      // The next member of a group starts its run.
      if (event.type === 'agent_start' && groupRef.current) setStatus('streaming');
    },
    [decorateApproval, reload, settle, settleGroupRun],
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
          // The server released the Session while it sat idle (lib/idle-sessions.ts):
          // nothing was running, and the next turn creates it again.
          if (err instanceof MastraClientError && err.status === 404) return;
          setTranscript((s) => ({ ...s, error: failureReason(err) }));
          setStatus('error');
        },
      });
      subscription.current = { key, sub };
    },
    [onEvent, unsubscribe],
  );

  /**
   * Read a conversation again once its stream is open: what was said between loading it and
   * listening reached neither. (Listening first isn't possible: /threads/:id/pending is what
   * opens a work thread's Session.) `known` are the messages the first load had. Resolves to
   * whether the run is still going.
   */
  const catchUp = useCallback(
    async (threadId: string, known: ReadonlySet<string>, stale: () => boolean) => {
      const heard = heardRef.current;
      const { data, pending } = await loadThread(threadId);
      if (stale()) return false;
      const loaded = uiMessagesToAgentController(data.messages ?? []);
      const running = pending.running === true;
      // A run that started or ended live since is newer than what was loaded.
      const current = heardRef.current === heard;
      setTranscript((s) => {
        const next = {
          ...s,
          messages: mergeLoaded(s.messages, loaded, known),
          speakers: { ...s.speakers, ...(pending.speakers ?? {}) },
        };
        return current ? reduceAgentControllerEvents(next, pending.events ?? []) : next;
      });
      if (!current) return statusRef.current === 'streaming';
      joinedRef.current = running;
      if (running) setStatus('streaming');
      // A group's next member may still start, so its stream stays open.
      else if (groupRef.current) setStatus('ready');
      else settle();
      return running;
    },
    [settle],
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
        let switched: string | undefined;
        if (key === SELF_SESSION) {
          // Continue the conversation shown, or start a new one.
          if (!threadRef.current) {
            threadRef.current = (await session.createThread()).id;
          } else if (boundRef.current !== threadRef.current) {
            await session.switchThread(threadRef.current);
          }
          boundRef.current = threadRef.current;
          // A work thread keeps the mode it was started in (server lib/work-threads.ts).
          if (opts?.mode) {
            switched = await session
              .switchMode(opts.mode)
              .then(() => opts.mode)
              .catch(() => undefined);
          }
        } else {
          // A group thread: the member the message names answers it, else the lead (server
          // lib/group-threads.ts hands the turn on from there). Not while a run goes: a
          // queued message is answered by whoever is speaking.
          const members = transcriptRef.current.members;
          const speaker =
            statusRef.current === 'streaming' ? undefined : firstSpeaker(members, text);
          if (speaker && transcriptRef.current.activeMode !== speaker.modeId) {
            switched = await session
              .switchMode(speaker.modeId)
              .then(() => speaker.modeId)
              .catch(() => undefined);
          }
        }
        setTranscript((s) =>
          reduceAgentControllerEvent(s, { type: '__thread__', threadId: threadRef.current }),
        );
        // The session's own mode_changed can come before the stream is open: the transcript
        // records the switch itself, so a chat with a specialist knows who it is with.
        if (switched) {
          const modeId = switched;
          setTranscript((s) => reduceAgentControllerEvent(s, { type: 'mode_changed', modeId }));
        }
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
   * The pending prompt is cleared optimistically so it closes at once, and put back when
   * the server refuses the answer (a 402 once a trial ended, say): the run is still parked,
   * so the card must stay answerable without a reload.
   */
  const resume = useCallback(
    async (toolCallId: string | undefined, resumeData: unknown) => {
      if (!toolCallId) return;
      let parked: Pick<AgentControllerTranscript, 'pendingSuspension' | 'pendingPlan'> = {
        pendingSuspension: null,
        pendingPlan: null,
      };
      setTranscript((s) => {
        parked = { pendingSuspension: s.pendingSuspension, pendingPlan: s.pendingPlan };
        return { ...s, pendingSuspension: null, pendingPlan: null, error: null, done: false };
      });
      setStatus('streaming');
      try {
        const session = controllerSession(sessionKey());
        await listen(sessionKey(), session);
        const ack = (await session.respondToToolSuspension(toolCallId, resumeData, {
          requestContext: turnFields(),
        })) as { ok: boolean; reason?: string };
        if (!ack.ok) {
          // Nothing is parked any more (answered elsewhere, or the run ended): no card.
          unsubscribe();
          setTranscript((s) => ({
            ...s,
            error: notTakenReason(ack.reason ?? 'no_pending_suspension'),
          }));
          setStatus('error');
        }
      } catch (err) {
        // Refused (signed out, out of credit …): the question is still waiting, so its
        // card comes back with the reason.
        unsubscribe();
        setTranscript((s) => ({
          ...s,
          pendingSuspension: s.pendingSuspension ?? parked.pendingSuspension,
          pendingPlan: s.pendingPlan ?? parked.pendingPlan,
          error: failureReason(err),
        }));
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
      // Only the latest open applies: an earlier one that resolves late is dropped.
      const seq = ++openSeq.current;
      const stale = () => seq !== openSeq.current;
      unsubscribe();
      let running = false;
      try {
        const { data, pending } = await loadThread(threadId);
        if (stale()) return { running: false, stale: true };
        running = pending.running === true;
        threadRef.current = threadId;
        // The agent monitor stops showing this thread's result as unread.
        markThreadSeen(threadId);
        workRef.current = pending.work === true;
        groupRef.current = (pending.members?.length ?? 0) > 0;
        joinedRef.current = running;
        setStatus(running ? 'streaming' : 'ready');
        const loaded = uiMessagesToAgentController(data.messages ?? []);
        setTranscript(
          reduceAgentControllerEvents(
            {
              ...emptyTranscript(),
              threadId,
              activeMode: pending.modeId ?? null,
              members: pending.members ?? [],
              speakers: pending.speakers ?? {},
              messages: loaded,
            },
            pending.events ?? [],
          ),
        );
        // A run going now streams in live from here; a group's next member may start any time.
        if (running || groupRef.current) {
          const key = sessionKey();
          const open = await listen(key, controllerSession(key)).then(
            () => true,
            () => false,
          );
          if (stale()) return { running: false, stale: true };
          if (open) {
            const known = new Set(loaded.map((m) => m.id));
            // The first load stands when this one fails.
            running = await catchUp(threadId, known, stale).catch(() => running);
            if (stale()) return { running: false, stale: true };
          } else setStatus('ready');
        }
      } catch {
        if (stale()) return { running: false, stale: true };
        threadRef.current = threadId;
        workRef.current = false;
        groupRef.current = false;
        setTranscript({ ...emptyTranscript(), threadId });
      }
      // Re-hydrate the learned OM facts (resource-scoped) onto the fresh transcript.
      refreshMemory();
      return { running, stale: false };
    },
    [refreshMemory, listen, catchUp, unsubscribe, sessionKey],
  );

  /** Clear the transcript and start a brand-new conversation (the next send makes a thread). */
  const reset = useCallback(() => {
    openSeq.current++;
    unsubscribe();
    threadRef.current = null;
    workRef.current = false;
    groupRef.current = false;
    joinedRef.current = false;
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

  /**
   * Branch the conversation shown at one of its messages and open the branch: the earlier
   * history stays, and the next message continues from there. The source conversation is
   * left as it was. Resolves to the branch's id, or null (the reason in `transcript.error`).
   */
  const branchFrom = useCallback(
    async (messageId: string): Promise<string | null> => {
      const threadId = threadRef.current ?? transcriptRef.current.threadId;
      if (!threadId) return null;
      try {
        const branchId = await branchThread(threadId, messageId);
        await openThread(branchId);
        setRefreshSignal((n) => n + 1);
        return branchId;
      } catch (err) {
        setTranscript((s) => ({ ...s, error: failureReason(err) }));
        return null;
      }
    },
    [openThread],
  );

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
    /** Branch the conversation at a message and open the branch. */
    branchFrom,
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
