import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAgentSeats, seatAgents } from '../../src/mastra/lib/agent-seats';
import { createControllerRoutes } from '../../src/mastra/routes/controller';
import { ctx, deps, find } from '../helpers/route-harness';

/** Saved agent seats (bead mastra-chat-kit-m7r.11), over a libSQL file per case. */

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-seats-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A new store each time, as after a restart. */
const memory = async () => {
  const storage = new LibSQLStore({ id: 'seats', url: `file:${dir}/s.db` });
  await storage.init();
  const store = await storage.getStore('memory');
  if (!store) throw new Error('no memory store');
  return store;
};

const KIT = { chat: 0, code: 1, research: 2, writer: 3, review: 4, data: 5 };

describe('agent seats', () => {
  it("gives new agents the next seats after the kit's own", async () => {
    expect(await seatAgents(await memory(), ['chat', 'billing', 'courier'])).toEqual({
      ...KIT,
      billing: 6,
      courier: 7,
    });
  });

  it('keeps every seat after a restart, an added agent and a removed one', async () => {
    await seatAgents(await memory(), ['billing', 'courier']);
    // Another order, one agent more, and billing gone.
    const later = await seatAgents(await memory(), ['archive', 'courier']);
    expect(later).toEqual({ ...KIT, billing: 6, courier: 7, archive: 8 });
    expect(await seatAgents(await memory(), ['billing'])).toEqual(later);
  });

  it('gives 144 agents 144 seats', async () => {
    const ids = Array.from({ length: 138 }, (_, i) => `agent-${i}`);
    const seats = Object.values(await seatAgents(await memory(), ids));
    expect(new Set(seats).size).toBe(144);
    expect(Math.max(...seats)).toBe(143);
  });

  it('reads once, and tries again after a failure', async () => {
    const store = await memory();
    const getStore = vi.fn(async () => store);
    getStore.mockRejectedValueOnce(new Error('database is down'));
    const seats = createAgentSeats(getStore, ['billing']);
    await expect(seats()).rejects.toThrow('database is down');
    expect((await seats()).billing).toBe(6);
    await seats();
    expect(getStore).toHaveBeenCalledTimes(2);
  });

  it('serves them, and only when the host keeps seats', async () => {
    const PATH = '/agent-controller/agent-seats';
    const routes = createControllerRoutes(deps({ agentSeats: async () => ({ billing: 6 }) }));
    const { c, captured } = ctx();
    await find(routes, PATH, 'GET').handler(c as never);
    expect(captured.body).toEqual({ seats: { billing: 6 } });
    expect(createControllerRoutes(deps()).some((r) => r.path === PATH)).toBe(false);
  });
});
