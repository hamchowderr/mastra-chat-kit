import { MastraClientError } from '@mastra/client-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

// mastra-chat-kit-015: the server releases a Session left idle, and the built-in routes
// then answer 404 until it is created again. A panel read creates it and reads once more.

const calls: string[] = [];
let released = true;

vi.mock('@/lib/agent-controller/controller-session', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/agent-controller/controller-session')>();
  return {
    ...real,
    controllerSession: () => ({
      create: async () => {
        calls.push('create');
        released = false;
        return { threadId: 't1' };
      },
      getGoal: async () => {
        calls.push('getGoal');
        if (released) throw new MastraClientError(404, 'Not Found', 'session not started');
        return { objective: 'ship it' };
      },
    }),
  };
});

afterEach(() => {
  calls.length = 0;
});

describe('withOwnSession', () => {
  it('creates the Session again after the server released it, and reads once more', async () => {
    const { withOwnSession } = await import('@/lib/agent-controller/workbench-panels');
    expect(await withOwnSession((s) => s.getGoal())).toEqual({ objective: 'ship it' });
    expect(calls).toEqual(['create', 'getGoal']);

    // Released on the server while the page stayed open.
    calls.length = 0;
    released = true;
    expect(await withOwnSession((s) => s.getGoal())).toEqual({ objective: 'ship it' });
    expect(calls).toEqual(['getGoal', 'create', 'getGoal']);
  });

  it('passes any other failure through', async () => {
    const { withOwnSession } = await import('@/lib/agent-controller/workbench-panels');
    await expect(
      withOwnSession(async () => {
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
  });
});
