import type { AgentController } from '@mastra/core/agent-controller';
import { afterEach, describe, expect, it } from 'vitest';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { getSharedStore } from '../../src/mastra/lib/storage';
import { WORK_THREAD_KEY } from '../../src/mastra/lib/work-thread-info';
import { createThreadRoutes } from '../../src/mastra/routes/threads';
import { ctx, deps, find } from '../helpers/route-harness';

/**
 * Branching a conversation (POST /agent-controller/threads/:id/branch) on Mastra's own
 * shared-history branches (session.thread.branch). On the shared libSQL store, as live:
 * branching needs the Memory's branch support.
 */

let controller: AgentController | undefined;
afterEach(async () => {
  await controller?.destroy();
  controller = undefined;
});

async function setup() {
  const resourceId = `u-branch-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  const storage = getSharedStore();
  controller = createChatAgentController({ storage, resourceId, browser: null });
  await controller.init();
  const session = await controller.createSession({ id: resourceId, resourceId });
  await session.thread.create({ title: 'Trip plans' });
  const threadId = session.thread.requireId();
  const memory = await storage.getStore('memory');
  if (!memory) throw new Error('no memory store');
  const at = (n: number) => new Date(Date.UTC(2026, 11, 30, 10, 0, n));
  const message = (id: string, role: 'user' | 'assistant', text: string, n: number) => ({
    id: `${threadId}-${id}`,
    role,
    threadId,
    resourceId,
    createdAt: at(n),
    content: { format: 2 as const, parts: [{ type: 'text' as const, text }] },
  });
  await memory.saveMessages({
    messages: [
      message('m1', 'user', 'Where should we go in May?', 1),
      message('m2', 'assistant', 'Lisbon or Porto.', 2),
      message('m3', 'user', 'Tell me about Porto.', 3),
      message('m4', 'assistant', 'Porto has port wine.', 4),
    ],
  });
  const routes = createThreadRoutes(deps({ getSession: async () => session }));
  const branch = find(routes, '/agent-controller/threads/:id/branch', 'POST');
  const read = find(routes, '/agent-controller/threads/:id/messages', 'GET');
  return { resourceId, session, threadId, memory, branch, read };
}

describe('branching a conversation', () => {
  it('keeps the history up to the message, opens the branch, and leaves the source alone', async () => {
    const { session, threadId, branch, read } = await setup();
    const call = ctx({ param: { id: threadId }, body: { messageId: `${threadId}-m2` } });
    await branch.handler(call.c);
    expect(call.captured.status).toBe(200);
    const made = call.captured.body as { threadId: string; title: string; branch: unknown };
    expect(made.title).toBe('Trip plans (branch)');
    expect(made.branch).toMatchObject({
      parentThreadId: threadId,
      branchPointMessageId: `${threadId}-m2`,
    });
    // The user's Session is on the branch now.
    expect(session.thread.getId()).toBe(made.threadId);

    const texts = async (id: string) => {
      const out = ctx({ param: { id } });
      await read.handler(out.c);
      return (out.captured.body as { messages: { parts: { text?: string }[] }[] }).messages.map(
        (m) => m.parts[0]?.text,
      );
    };
    expect(await texts(made.threadId)).toEqual(['Where should we go in May?', 'Lisbon or Porto.']);
    expect(await texts(threadId)).toHaveLength(4);
  });

  it('refuses a missing message id, another user’s thread and a work thread', async () => {
    const { resourceId, threadId, memory, branch } = await setup();
    const noId = ctx({ param: { id: threadId }, body: {} });
    await branch.handler(noId.c);
    expect(noId.captured.status).toBe(400);

    const other = ctx({ param: { id: 'someone-elses' }, body: { messageId: 'x' } });
    await branch.handler(other.c);
    expect(other.captured.status).toBe(404);

    const now = new Date();
    const workId = `${threadId}-work`;
    await memory.saveThread({
      thread: {
        id: workId,
        resourceId,
        title: 'Work',
        createdAt: now,
        updatedAt: now,
        metadata: {
          [WORK_THREAD_KEY]: { parentThreadId: threadId, title: 'Work', status: 'done' },
        },
      },
    });
    const work = ctx({ param: { id: workId }, body: { messageId: 'x' } });
    await branch.handler(work.c);
    expect(work.captured.status).toBe(409);
  });
});
