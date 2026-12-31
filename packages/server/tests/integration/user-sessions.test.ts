import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { getSharedStore } from '../../src/mastra/lib/storage';

/**
 * One Session per user (resource id) on one AgentController, on AIMock. This is what
 * the routes rely on when the server runs with auth: each signed-in user gets their own
 * Session, and `session.thread.list()` — which the routes use to check ownership —
 * returns only that user's threads.
 *
 * It runs on the shared store, as the live server does. Since core 1.91,
 * `thread.list()` reads through the agent's Memory, so with a separate controller
 * store a new thread would not be listed until its first message. Fresh resource ids
 * keep the rows from earlier runs out of the result.
 */
describe('a Session per user (AIMock)', () => {
  it("keeps each user's threads to themselves", async () => {
    const controller = createChatAgentController({
      storage: getSharedStore(),
      browser: null,
    });
    await controller.init();
    const run = randomUUID();
    const alice = await controller.createSession({ resourceId: `alice-${run}` });
    const bob = await controller.createSession({ resourceId: `bob-${run}` });

    await alice.thread.create({ title: 'alice' });
    await alice.sendMessage({ content: 'Hello' });
    const aliceThread = alice.thread.requireId();
    await bob.thread.create({ title: 'bob' });
    const bobThread = bob.thread.requireId();

    const aliceIds = (await alice.thread.list()).map((t) => t.id);
    const bobIds = (await bob.thread.list()).map((t) => t.id);
    // A session's id defaults to its resourceId, so getSession finds it by that.
    expect(await controller.getSession(`alice-${run}`)).toBe(alice);
    await controller.destroy();

    expect(aliceIds).toContain(aliceThread);
    expect(aliceIds).not.toContain(bobThread);
    expect(bobIds).toContain(bobThread);
    expect(bobIds).not.toContain(aliceThread);
  });
});

describe('every Session the controller creates', () => {
  // Mastra's built-in POST /sessions calls createSession directly, never getChatSession,
  // so the grants must come from the controller itself (onSessionCreated).
  it('runs the auto-allowed tools without asking, and still asks for the rest', async () => {
    const controller = createChatAgentController({ browser: null });
    await controller.init();
    const session = await controller.createSession({ resourceId: `grants-${randomUUID()}` });
    try {
      expect(session.resolveToolApproval('task_write')).toBe('allow');
      expect(session.resolveToolApproval('ask_user')).toBe('allow');
      expect(session.resolveToolApproval('mastra_workspace_execute_command')).not.toBe('allow');
    } finally {
      await controller.destroy();
    }
  });
});
