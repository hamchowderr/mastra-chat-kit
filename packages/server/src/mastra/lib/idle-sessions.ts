import type { AgentController } from '@mastra/core/agent-controller';

// Releases the Sessions users leave behind. Each signed-in user gets a live Session
// (Mastra's built-in POST /sessions, or getChatSession), which the controller keeps for
// the life of the process along with its grants and queue. A Session that has sat idle
// past the window, with no run going and no approval or question waiting, is torn down
// with the controller's own deleteSession: threads and messages stay stored, and the
// browser creates the Session again on its next request (web lib/agent-controller/
// workbench-panels.ts withOwnSession, and every send creates it first).
//
// Work-thread Sessions (`…::work:<threadId>`) are left to lib/work-threads.ts, which
// releases them on its own, shorter timer.
//
// Checked against @mastra/core 1.91: AgentController.onSessionCreated / onSessionDeleted
// / deleteSession / registerInterval (reference-agent-controller-agent-controller-class.md), Session.subscribe
// and Session.displayState (reference-agent-controller-session.md).

type Session = Parameters<Parameters<AgentController['onSessionCreated']>[0]>[0];

type Tracked = { session: Session; lastActive: number; unsubscribe: () => void };

export type IdleSessionOptions = {
  /** How long a Session may sit idle before it is released. */
  idleMs: number;
  /** How often to look. Defaults to a quarter of `idleMs`, at most a minute. */
  sweepMs?: number;
  /** The clock (tests). */
  now?: () => number;
};

/** Whether anything is running on the Session or waiting on the person. */
export function isBusy(session: Session): boolean {
  const state = session.displayState.get();
  return state.isRunning || state.pendingApprovals.size > 0 || state.pendingSuspensions.size > 0;
}

/**
 * Start releasing idle Sessions on `controller`. Returns the sweep (for tests) and a
 * stop function.
 */
export function releaseIdleSessions(controller: AgentController, options: IdleSessionOptions) {
  const now = options.now ?? Date.now;
  const tracked = new Map<string, Tracked>();

  const stopCreated = controller.onSessionCreated((session, info) => {
    if (info.restored) return;
    const id = session.identity.getId();
    if (id.includes('::work:')) return;
    tracked.get(id)?.unsubscribe();
    const entry: Tracked = { session, lastActive: now(), unsubscribe: () => undefined };
    // Any event (a turn, an answer, a mode switch) counts as use.
    entry.unsubscribe = session.subscribe(() => {
      entry.lastActive = now();
    });
    tracked.set(id, entry);
  });
  const stopDeleted = controller.onSessionDeleted((session) => {
    const id = session.identity.getId();
    const entry = tracked.get(id);
    if (entry?.session !== session) return;
    entry.unsubscribe();
    tracked.delete(id);
  });

  /** Release every Session idle past the window. Resolves to the ids released. */
  async function sweep(): Promise<string[]> {
    const released: string[] = [];
    for (const [id, entry] of tracked) {
      if (isBusy(entry.session)) {
        entry.lastActive = now();
        continue;
      }
      if (now() - entry.lastActive < options.idleMs) continue;
      const deleted = await controller.deleteSession({ sessionId: id }).catch(() => false);
      if (deleted) released.push(id);
      // A Session that was already gone is forgotten too.
      if (tracked.get(id) === entry) {
        entry.unsubscribe();
        tracked.delete(id);
      }
    }
    return released;
  }

  // The controller's own interval: started by init(), stopped by stopIntervals() or destroy().
  const intervalId = 'release-idle-sessions';
  controller.registerInterval({
    id: intervalId,
    immediate: false,
    intervalMs: options.sweepMs ?? Math.min(60_000, Math.max(1_000, options.idleMs / 4)),
    handler: async () => {
      await sweep().catch(() => undefined);
    },
  });

  return {
    sweep,
    /** How many Sessions are being watched (tests). */
    size: () => tracked.size,
    stop() {
      controller.removeInterval({ id: intervalId });
      stopCreated();
      stopDeleted();
      for (const entry of tracked.values()) entry.unsubscribe();
      tracked.clear();
    },
  };
}
