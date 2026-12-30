import type { AgentController } from '@mastra/core/agent-controller';
import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { chatAgent } from '../../src/mastra/agents/chat';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { type AgentStatusTracker, trackAgentStatus } from '../../src/mastra/lib/agent-status';

/**
 * The monitor's status record (lib/agent-status.ts) over a real controller on AIMock:
 * Mastra's own run outcomes (subscribeToThread withRunStatus) plus Session events.
 */

let controller: AgentController | undefined;
let tracker: AgentStatusTracker | undefined;
afterEach(async () => {
  tracker?.stop();
  await controller?.destroy();
  controller = undefined;
  tracker = undefined;
});

async function waitFor(check: () => boolean, ms = 15_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

async function setup(resourceId: string, storage = new InMemoryStore(), browser?: null) {
  controller = createChatAgentController({
    storage,
    resourceId,
    ...(browser === null ? { browser } : {}),
  });
  tracker = trackAgentStatus(controller, { agent: chatAgent });
  await controller.init();
  const session = await controller.createSession({ resourceId });
  await session.thread.create({ title: 'status' });
  const threadId = session.thread.requireId();
  const record = () => tracker?.get(resourceId, threadId);
  const statuses: string[] = [];
  tracker.onChange((r) => {
    if (r.threadId === threadId && statuses.at(-1) !== r.status) statuses.push(r.status);
  });
  return { session, threadId, record, statuses };
}

describe('agent status record', () => {
  it('runs, then succeeds, with the time the status began', async () => {
    const { session, record, statuses } = await setup('u-status-reply');
    const before = Date.now();
    await session.sendMessage({ content: 'Hello' });
    await waitFor(() => record()?.status === 'success');
    expect(statuses).toContain('running');
    expect(record()?.since).toBeGreaterThanOrEqual(before);
    expect(record()?.sessionId).toBeTruthy();
  });

  it('waits on an approval, names the tool, then succeeds once approved', async () => {
    const { session, record } = await setup('u-status-approve');
    // biome-ignore lint/suspicious/noExplicitAny: AgentControllerEvent union is wide
    const events: any[] = [];
    session.subscribe((e) => {
      events.push(e);
    });
    const done = session.sendMessage({ content: "What's the weather in Los Angeles?" });
    await waitFor(() => record()?.status === 'suspended');
    // What it asks, in one line: the approval's most telling argument (the city here).
    expect(record()).toMatchObject({
      waitingOn: 'approval',
      tool: 'getWeather',
      ask: expect.stringMatching(/Los Angeles/i),
    });
    const gate = events.filter((e) => e.type === 'tool_approval_required').at(-1);
    session.respondToToolApproval({ decision: 'approve', toolCallId: gate.toolCallId });
    await done;
    await waitFor(() => record()?.status === 'success');
    expect(record()?.toolCount).toBeGreaterThanOrEqual(1);
    expect(record()?.waitingOn).toBeUndefined();
    expect(record()?.ask).toBeUndefined();
  });

  it.each([
    'approve',
    'decline',
  ] as const)('after %s it is running again before the run ends, and stops naming the ended tool', async (decision) => {
    const { session, threadId, record } = await setup(`u-status-answered-${decision}`);
    const seen: string[] = [];
    tracker?.onChange((r) => {
      if (r.threadId === threadId) seen.push(`${r.status}:${r.tool ?? '-'}`);
    });
    const done = session.sendMessage({ content: "What's the weather in Los Angeles?" });
    await waitFor(() => record()?.status === 'suspended');
    const startedAt = record()?.startedAt;
    expect(startedAt).toBeLessThanOrEqual(record()?.since as number);
    session.respondToToolApproval({ decision, toolCallId: record()?.toolCallId as string });
    await done;
    await waitFor(() => record()?.status === 'success');
    // Waiting on the person is part of the same run.
    expect(record()?.startedAt).toBe(startedAt);
    const waited = seen.lastIndexOf('suspended:getWeather');
    expect(waited).toBeGreaterThan(-1);
    // Between the answer and the run's end, not only after it.
    const after = seen.slice(waited + 1);
    expect(after).toContain('running:-');
    expect(after.indexOf('running:-')).toBeLessThan(after.indexOf('success:-'));
    expect(record()?.tool).toBeUndefined();
  });

  it('after an answer it is running again before the run ends', async () => {
    const { session, threadId, record } = await setup(
      'u-status-question',
      new InMemoryStore(),
      null,
    );
    session.grantTool('ask_user');
    const seen: string[] = [];
    tracker?.onChange((r) => {
      if (r.threadId === threadId) seen.push(r.status);
    });
    const done = session.sendMessage({ content: 'Deploy the app for me.' });
    await waitFor(() => record()?.status === 'suspended');
    expect(record()?.waitingOn).toBe('question');
    const asked = seen.length;
    // The mock's reply after the answer may not stream cleanly; the status is what counts.
    await session.respondToToolSuspension({ resumeData: 'production' }).catch(() => undefined);
    await done.catch(() => undefined);
    expect(seen.slice(asked)[0]).toBe('running');
  });

  it('names the helper only while it works, then succeeds', async () => {
    const { session, threadId, record } = await setup('u-status-helper', new InMemoryStore(), null);
    const seen: string[] = [];
    tracker?.onChange((r) => {
      if (r.threadId === threadId) seen.push(`${r.status}:${r.helper ?? '-'}`);
    });
    session.subscribe((event) => {
      if (event.type === 'tool_approval_required')
        session.respondToToolApproval({ decision: 'approve', toolCallId: event.toolCallId });
    });
    await session.sendMessage({ content: 'Use the code subagent to create hello.txt' });
    await waitFor(() => record()?.status === 'success');
    const helped = seen.lastIndexOf('running:code');
    expect(helped).toBeGreaterThan(-1);
    expect(seen.slice(helped + 1)).toContain('running:-');
    expect(record()?.helper).toBeUndefined();
  });

  it('records a stop as aborted with a reason', async () => {
    const { session, record } = await setup('u-status-abort');
    const done = session.sendMessage({ content: "What's the weather in Los Angeles?" });
    await waitFor(() => record()?.status === 'suspended');
    await session.abort();
    await done.catch(() => undefined);
    await waitFor(() => record()?.status === 'aborted');
    expect(record()?.reason).toBeTruthy();
    expect(record()?.reason).not.toMatch(/restart/i);
  });

  it('keeps users apart', async () => {
    const { session } = await setup('u-status-a');
    await session.sendMessage({ content: 'Hello' });
    expect(tracker?.list('u-status-a').length).toBe(1);
    expect(tracker?.list('u-status-b')).toEqual([]);
  });

  // Truth audit (bead mastra-chat-kit-0z6.6): the record never shows a false status.

  it('truth: a crashed run is failed with the reason, and never left running', async () => {
    const { session, record } = await setup('u-truth-crash');
    await session.sendMessage({ content: 'Monitor audit: crash this run.' }).catch(() => undefined);
    await waitFor(() => record()?.status === 'failed');
    expect(record()?.reason).toBeTruthy();
    await new Promise((r) => setTimeout(r, 300));
    expect(record()?.status).toBe('failed');
  });

  it('truth: after a restart a thread that waited on approval is not shown as waiting or running', async () => {
    const storage = new InMemoryStore();
    const first = await setup('u-truth-restart', storage);
    void first.session
      .sendMessage({ content: "What's the weather in Los Angeles?" })
      .catch(() => undefined);
    await waitFor(() => first.record()?.status === 'suspended');
    // The restart: the old controller and tracker go away, a new pair starts on the same store.
    tracker?.stop();
    await controller?.destroy();
    controller = createChatAgentController({ storage, resourceId: 'u-truth-restart' });
    tracker = trackAgentStatus(controller, { agent: chatAgent });
    await controller.init();
    const session = await controller.createSession({ resourceId: 'u-truth-restart' });
    await session.thread.switch({ threadId: first.threadId });
    await new Promise((r) => setTimeout(r, 1_000));
    const after = tracker.get('u-truth-restart', first.threadId);
    expect(['running', 'suspended']).not.toContain(after?.status);
  });

  it('keeps the thread goal on the record, so the monitor can show a paused goal', async () => {
    const { session, threadId, record } = await setup('u-status-goal');
    const agent = controller?.getCurrentAgent(session);
    await agent?.setObjective('Ship the pricing page', {
      threadId,
      resourceId: 'u-status-goal',
      maxRuns: 3,
    });
    await agent?.updateObjectiveOptions({ threadId, status: 'paused' });
    expect((await agent?.getObjective({ threadId }))?.status).toBe('paused');
    // Each run's end reads the goal from Mastra again.
    await session.sendMessage({ content: 'Hello' });
    await waitFor(() => record()?.goal !== undefined);
    expect(record()?.goal).toMatchObject({ objective: 'Ship the pricing page', status: 'paused' });
  });
});
