import type { AgentController } from '@mastra/core/agent-controller';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackAgentStatus } from '../../src/mastra/lib/agent-status';

/**
 * What Mastra sends no event for (lib/agent-status.ts): an approval was answered, while the
 * tool itself still runs for minutes. The record reads that from the Session's display state.
 */

type Call = { toolCallId: string; toolName: string; args: unknown };

function fakeSession() {
  let listener: (event: Record<string, unknown>) => void = () => undefined;
  const pendingApprovals = new Map<string, Call>();
  const session = {
    identity: { getId: () => 's', getResourceId: () => 'u' },
    thread: { getId: () => 't' },
    displayState: { get: () => ({ pendingApprovals, pendingSuspensions: new Map() }) },
    subscribe: (fn: typeof listener) => {
      listener = fn;
      return () => undefined;
    },
  };
  const emit = (type: string, over: Record<string, unknown> = {}) => listener({ type, ...over });
  /** A tool starts and parks on its approval. */
  const park = (toolCallId: string, toolName: string, command: string) => {
    const call = { toolCallId, toolName, args: { command } };
    emit('tool_start', call);
    pendingApprovals.set(toolCallId, call);
    emit('tool_approval_required', call);
  };
  return { session, emit, park, pendingApprovals };
}

function track(session: unknown) {
  const controller = {
    onSessionCreated: (fn: (s: unknown) => void) => {
      fn(session);
      return () => undefined;
    },
    onSessionDeleted: () => () => undefined,
  } as unknown as AgentController;
  return trackAgentStatus(controller, {
    agent: {
      subscribeToThread: () => new Promise(() => undefined),
      getObjective: async () => undefined,
    } as unknown as Parameters<typeof trackAgentStatus>[1]['agent'],
  });
}

let tracker: ReturnType<typeof track>;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  tracker.stop();
  vi.useRealTimers();
});

describe('answers and running tools', () => {
  it('is running as soon as the approval is given, while the approved command still runs', () => {
    const s = fakeSession();
    tracker = track(s.session);
    s.emit('agent_start');
    s.park('a', 'run', 'pnpm build');
    vi.advanceTimersByTime(60_000);
    expect(tracker.get('u', 't')).toMatchObject({ status: 'suspended', ask: 'pnpm build' });
    s.pendingApprovals.delete('a');
    vi.advanceTimersByTime(500);
    expect(tracker.get('u', 't')).toMatchObject({ status: 'running', tool: 'run' });
    s.emit('tool_end', { toolCallId: 'a' });
    expect(tracker.get('u', 't')?.tool).toBeUndefined();
  });

  it('keeps waiting on the second approval when only the first is answered', () => {
    const s = fakeSession();
    tracker = track(s.session);
    s.emit('agent_start');
    s.park('a', 'run', 'first');
    s.park('b', 'run', 'second');
    s.pendingApprovals.delete('b');
    vi.advanceTimersByTime(500);
    expect(tracker.get('u', 't')).toMatchObject({
      status: 'suspended',
      toolCallId: 'a',
      ask: 'first',
    });
    s.pendingApprovals.delete('a');
    vi.advanceTimersByTime(500);
    expect(tracker.get('u', 't')?.status).toBe('running');
  });

  it('names a helper that starts right after its approval, also when another call still waits', () => {
    const s = fakeSession();
    tracker = track(s.session);
    s.emit('agent_start');
    s.park('a', 'subagent', 'first');
    s.pendingApprovals.delete('a');
    s.emit('subagent_start', { agentType: 'code' });
    expect(tracker.get('u', 't')).toMatchObject({ status: 'running', helper: 'code' });
    s.park('b', 'run', 'second');
    expect(tracker.get('u', 't')?.helper).toBeUndefined();
    s.pendingApprovals.delete('b');
    vi.advanceTimersByTime(500);
    expect(tracker.get('u', 't')).toMatchObject({ status: 'running', helper: 'code' });
    s.emit('subagent_end');
    expect(tracker.get('u', 't')?.helper).toBeUndefined();
  });

  it('does not take a thread switch for an answer', () => {
    const s = fakeSession();
    tracker = track(s.session);
    s.emit('agent_start');
    s.park('a', 'run', 'first');
    s.emit('thread_changed');
    s.pendingApprovals.clear();
    vi.advanceTimersByTime(5_000);
    expect(tracker.get('u', 't')?.status).toBe('suspended');
  });

  it('names the tool still running when another ends, and counts a long reply as activity', () => {
    const s = fakeSession();
    tracker = track(s.session);
    s.emit('agent_start');
    s.emit('tool_start', { toolCallId: 'a', toolName: 'search' });
    s.emit('tool_start', { toolCallId: 'b', toolName: 'read' });
    s.emit('tool_end', { toolCallId: 'b' });
    expect(tracker.get('u', 't')).toMatchObject({ tool: 'search', toolCount: 2 });
    s.emit('tool_end', { toolCallId: 'a' });
    const before = tracker.get('u', 't')?.lastSignalAt ?? 0;
    vi.advanceTimersByTime(30_000);
    s.emit('message_update');
    expect(tracker.get('u', 't')?.lastSignalAt).toBe(before + 30_000);
  });
});
