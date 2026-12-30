import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { releaseIdleSessions } from '../../src/mastra/lib/idle-sessions';

// mastra-chat-kit-015: a Session idle past the window is released; one with something
// running or waiting on the person is kept; a work thread's is left to work-threads.ts.

async function setup() {
  const controller = createChatAgentController({
    storage: new InMemoryStore(),
    resourceId: 'idle-user',
    browser: null,
  });
  await controller.init();
  let clock = 1_000_000;
  const idle = releaseIdleSessions(controller, { idleMs: 60_000, now: () => clock });
  return {
    controller,
    idle,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

describe('releaseIdleSessions', () => {
  it('releases a Session idle past the window and keeps a recent one', async () => {
    const { controller, idle, advance } = await setup();
    cleanup = async () => {
      idle.stop();
      await controller.destroy();
    };
    await controller.createSession({ id: 'alice', resourceId: 'alice' });
    expect(idle.size()).toBe(1);

    advance(30_000);
    expect(await idle.sweep()).toEqual([]);
    expect(await controller.getSession('alice')).toBeDefined();

    advance(31_000);
    expect(await idle.sweep()).toEqual(['alice']);
    expect(await controller.getSession('alice')).toBeUndefined();
    expect(idle.size()).toBe(0);

    // The next request creates it again, and it is watched again.
    await controller.createSession({ id: 'alice', resourceId: 'alice' });
    expect(idle.size()).toBe(1);
  });

  it('keeps a Session parked on an approval or a question, however long it waits', async () => {
    const { controller, idle, advance } = await setup();
    cleanup = async () => {
      idle.stop();
      await controller.destroy();
    };
    const session = await controller.createSession({ id: 'bob', resourceId: 'bob' });
    const real = session.displayState.get();
    const parked = vi.spyOn(session.displayState, 'get').mockReturnValue({
      ...real,
      pendingApprovals: new Map([['call-1', {}]]),
    } as never);

    advance(10 * 60_000);
    expect(await idle.sweep()).toEqual([]);
    expect(await controller.getSession('bob')).toBeDefined();

    // Answered: the idle window starts again from the last look.
    parked.mockRestore();
    advance(30_000);
    expect(await idle.sweep()).toEqual([]);
    advance(31_000);
    expect(await idle.sweep()).toEqual(['bob']);
  });

  it("leaves a work thread's Session to the work-thread timer", async () => {
    const { controller, idle, advance } = await setup();
    cleanup = async () => {
      idle.stop();
      await controller.destroy();
    };
    await controller.createSession({
      id: 'carol::work:t1',
      resourceId: 'carol',
      createInitialThread: false,
    });
    expect(idle.size()).toBe(0);
    advance(10 * 60_000);
    expect(await idle.sweep()).toEqual([]);
    expect(await controller.getSession('carol::work:t1')).toBeDefined();
  });

  it('forgets a Session something else deleted', async () => {
    const { controller, idle } = await setup();
    cleanup = async () => {
      idle.stop();
      await controller.destroy();
    };
    await controller.createSession({ id: 'dan', resourceId: 'dan' });
    await controller.deleteSession({ sessionId: 'dan' });
    expect(idle.size()).toBe(0);
  });
});
