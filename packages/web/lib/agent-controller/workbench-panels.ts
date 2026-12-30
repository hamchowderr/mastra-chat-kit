'use client';

import { MastraClientError } from '@mastra/client-js';
import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from 'react';
import { type AgentControllerSession, controllerSession, SELF_SESSION } from './controller-session';
import type {
  AgentControllerGoal,
  AgentControllerSchedule,
  AgentControllerTranscript,
} from './events';

/**
 * The user's own Session, created once per page (get-or-create on the server, so a
 * reload resumes it). The goal and memory panels read it before any turn.
 */
let ownSession: Promise<unknown> | null = null;
export function startOwnSession(): Promise<unknown> {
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
 * Read from the user's own Session. The server releases a Session that sat idle
 * (server lib/idle-sessions.ts) and the built-in routes then answer 404, so a 404
 * creates it again and reads once more.
 */
export async function withOwnSession<T>(
  read: (session: AgentControllerSession) => Promise<T>,
): Promise<T> {
  await startOwnSession();
  try {
    return await read(controllerSession(SELF_SESSION));
  } catch (err) {
    if (!(err instanceof MastraClientError) || err.status !== 404) throw err;
    ownSession = null;
    await startOwnSession();
    return read(controllerSession(SELF_SESSION));
  }
}

/**
 * The workbench panels' data that isn't folded from events: the goal already set on the
 * user's Session, the facts observational memory has distilled, and the agent's
 * schedules. Each loads on mount; the chat hook calls `refreshMemory` after a thread
 * switch and `refreshSchedules` after a run settles.
 */
export function useWorkbenchPanels(
  setTranscript: Dispatch<SetStateAction<AgentControllerTranscript>>,
) {
  // Recurring schedules the agent has set up (fetched, not folded from events —
  // schedule CRUD goes through the start/stop_schedule tools, so the panel refetches
  // when a run settles). Read-only in the UI.
  const [schedules, setSchedules] = useState<AgentControllerSchedule[]>([]);

  // Load any objective already set on the session's active thread (durable across a
  // reload within the server's lifetime). Live updates then arrive as `goal_evaluation`
  // events and fold onto this via the reducer.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const goal = (await withOwnSession((session) => session.getGoal())) as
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
  }, [setTranscript]);

  // Hydrate the Memory panel with the facts OM has already distilled (resource-scoped,
  // so they apply across all of this user's chats). Called on mount and after switching/
  // resetting threads, so the panel shows learned memory on load instead of a bare empty
  // state — the live token windows still fill in from `om_status` on the next run.
  const refreshMemory = useCallback(async () => {
    try {
      const record = (await withOwnSession((session) => session.getOMRecord())) as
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
  }, [setTranscript]);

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

  return { schedules, refreshMemory, refreshSchedules };
}
