'use client';

// What a person can do to an agent's run from outside its conversation: approve, decline, stop
// and resume. The agent monitor's rows and the Agents page's stories both use it. UI-free.

import { useState } from 'react';
import {
  controllerSession,
  failureReason,
  notTakenReason,
  SELF_SESSION,
  workSession,
} from './controller-session';
import type { MonitorCard } from './use-agent-monitor';

/** Each action says whether the server took it; if not, `onError` got the reason. */
export function useCardActions({
  onError,
  onChanged,
}: {
  onError: (message: string) => void;
  /** After Resume: read the schedules and threads again. */
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const sessionOf = (card: MonitorCard) =>
    controllerSession(card.work ? workSession(card.threadId) : SELF_SESSION);

  /** `act` returns why it was not taken, if so. */
  const run = async (act: () => Promise<string | undefined>): Promise<boolean> => {
    setBusy(true);
    try {
      const refused = await act();
      if (refused !== undefined) onError(refused);
      return refused === undefined;
    } catch (err) {
      onError(failureReason(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const decide = (card: MonitorCard, approve: boolean) =>
    run(async () => {
      if (!card.toolCallId) return notTakenReason(undefined);
      const ack = (await sessionOf(card).approveTool(card.toolCallId, approve)) as {
        ok: boolean;
        reason?: string;
      };
      return ack.ok ? undefined : notTakenReason(ack.reason);
    });

  const stop = (card: MonitorCard) =>
    run(async () => {
      await sessionOf(card).abort();
      return undefined;
    });

  // Resume what is on hold. A goal: Mastra's goal API on the thread's Session (the main chat
  // switches to the thread first), with a spent budget raised by one more round (Mastra's
  // docs-harness-goals.md: "Raise maxRuns, then resume the objective"), then one turn so the
  // agent carries on. A schedule: Mastra's schedules.resume through the kit's route.
  const resume = (card: MonitorCard) =>
    run(async () => {
      const held = card.paused;
      if (!held) return undefined;
      if (held.kind === 'schedule') {
        const res = await fetch(
          `/api/agent-controller/schedules/${encodeURIComponent(held.scheduleId)}/resume`,
          { method: 'POST' },
        );
        if (!res.ok) throw new Error(`Could not resume the schedule (${res.status}).`);
      } else {
        const s = sessionOf(card);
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
      return undefined;
    });

  return { busy, decide, stop, resume };
}
