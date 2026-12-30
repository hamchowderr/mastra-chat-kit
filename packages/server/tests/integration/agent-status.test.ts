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

async function setup(resourceId: string) {
  controller = createChatAgentController({ storage: new InMemoryStore(), resourceId });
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
    expect(record()).toMatchObject({ waitingOn: 'approval', tool: 'getWeather' });
    const gate = events.filter((e) => e.type === 'tool_approval_required').at(-1);
    session.respondToToolApproval({ decision: 'approve', toolCallId: gate.toolCallId });
    await done;
    await waitFor(() => record()?.status === 'success');
    expect(record()?.toolCount).toBeGreaterThanOrEqual(1);
    expect(record()?.waitingOn).toBeUndefined();
  });

  it('records a stop as aborted with a reason', async () => {
    const { session, record } = await setup('u-status-abort');
    const done = session.sendMessage({ content: "What's the weather in Los Angeles?" });
    await waitFor(() => record()?.status === 'suspended');
    await session.abort();
    await done.catch(() => undefined);
    await waitFor(() => record()?.status === 'aborted');
    expect(record()?.reason).toBeTruthy();
  });

  it('keeps users apart', async () => {
    const { session } = await setup('u-status-a');
    await session.sendMessage({ content: 'Hello' });
    expect(tracker?.list('u-status-a').length).toBe(1);
    expect(tracker?.list('u-status-b')).toEqual([]);
  });
});
