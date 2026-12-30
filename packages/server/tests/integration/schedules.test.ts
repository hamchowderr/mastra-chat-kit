import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { createControllerRoutes } from '../../src/mastra/routes/controller';
import {
  listSchedules,
  startSchedule,
  startScheduleInput,
  stopSchedule,
} from '../../src/mastra/tools/schedule';
import { callTool } from '../helpers/call-tool';
import { deps, find } from '../helpers/route-harness';

type Schedule = {
  id: string;
  status: string;
  cron: string;
  prompt: string;
  runAt?: number;
  endAt?: number;
  timezone?: string;
};
type ScheduleList = { schedules: { id: string }[] };

/**
 * Recurring schedules (698.18) — the start_schedule / stop_schedule / list_schedules
 * tools over Mastra's native `mastra.schedules` service. Hermetic: a bare Mastra with
 * an InMemoryStore (which implements the `schedules` domain), no model calls, no spend.
 * Proves the acceptance criteria — create returns an id, the row persists + lists, and
 * it can be paused by id — by driving the SAME tool code the chat agent calls, with a
 * fabricated tool context (`ctx.mastra` + `ctx.agent`), exactly as the live controller does.
 *
 * The cron is fixed far in the future so the scheduler tick never fires the agent
 * during the test; `mastra.shutdown()` stops the worker tick loop between cases.
 */
describe('recurring schedules — start/stop/list tools (native mastra.schedules)', () => {
  // A Mastra per test so each starts from an empty schedules store.
  let mastra: Mastra;
  const agent = { threadId: 't-sched', resourceId: 'r-sched', agentId: 'chat' };
  const FUTURE_CRON = '0 0 1 1 *'; // 00:00 on Jan 1 — never within a test run

  afterEach(async () => {
    await mastra?.shutdown();
  });

  it('creates a schedule that returns an id and persists, then pauses it by id', async () => {
    mastra = new Mastra({ storage: new InMemoryStore() });

    // start_schedule → returns a stable id + active status.
    const created = await callTool<Schedule>(
      startSchedule,
      { cron: FUTURE_CRON, prompt: 'Post the daily standup summary.', name: 'standup' },
      { mastra, agent },
    );
    expect(created.id).toBeTruthy();
    expect(created.status).toBe('active');
    expect(created.cron).toBe(FUTURE_CRON);
    expect(created.prompt).toContain('standup summary');

    // Persisted: the native service can read it straight back by id.
    const fetched = await mastra.schedules.get(created.id);
    expect(fetched).not.toBeNull();
    expect(fetched?.status).toBe('active');

    // list_schedules surfaces it as a flat view.
    const listed = await callTool<ScheduleList>(listSchedules, {}, { mastra, agent });
    expect(listed.schedules.map((s) => s.id)).toContain(created.id);

    // stop_schedule pauses it (reversible — the row survives).
    const paused = await callTool<Schedule>(
      stopSchedule,
      { scheduleId: created.id },
      { mastra, agent },
    );
    expect(paused.id).toBe(created.id);
    expect(paused.status).toBe('paused');

    // And the pause is durable in the store.
    const after = await mastra.schedules.get(created.id);
    expect(after?.status).toBe('paused');
  });

  it('requires a conversation thread to create a schedule', async () => {
    mastra = new Mastra({ storage: new InMemoryStore() });
    await expect(
      // No agent thread/resource → the tool refuses (a schedule fires into a thread).
      callTool<Schedule>(startSchedule, { cron: FUTURE_CRON, prompt: 'x' }, { mastra, agent: {} }),
    ).rejects.toThrow(/thread/i);
  });

  it("runs once at a time, or repeats until an end date, in the user's zone", async () => {
    mastra = new Mastra({ storage: new InMemoryStore() });
    const inAYear = Date.now() + 365 * 24 * 3600 * 1000;
    const once = await callTool<Schedule>(
      startSchedule,
      { runAt: new Date(inAYear).toISOString(), prompt: 'Renew the domain.' },
      { mastra, agent },
    );
    expect(once).toMatchObject({ cron: '', runAt: inAYear, status: 'active' });

    const zone = { get: (k: string) => (k === 'timeZone' ? 'America/Los_Angeles' : undefined) };
    const bounded = await callTool<Schedule>(
      startSchedule,
      { cron: FUTURE_CRON, endAt: new Date(inAYear).toISOString(), prompt: 'Daily check.' },
      { mastra, agent, requestContext: zone },
    );
    expect(bounded).toMatchObject({
      cron: FUTURE_CRON,
      endAt: inAYear,
      timezone: 'America/Los_Angeles',
    });
  });

  it('takes either a cadence or a time, and an end date only with a cadence', () => {
    const at = new Date(Date.now() + 3600_000).toISOString();
    const ok = (v: unknown) => startScheduleInput.safeParse(v).success;
    expect(ok({ cron: FUTURE_CRON, prompt: 'x' })).toBe(true);
    expect(ok({ runAt: at, prompt: 'x' })).toBe(true);
    expect(ok({ cron: FUTURE_CRON, endAt: at, prompt: 'x' })).toBe(true);
    expect(ok({ prompt: 'x' })).toBe(false);
    expect(ok({ cron: FUTURE_CRON, runAt: at, prompt: 'x' })).toBe(false);
    expect(ok({ runAt: at, endAt: at, prompt: 'x' })).toBe(false);
    expect(ok({ runAt: 'tomorrow at 9', prompt: 'x' })).toBe(false);
  });

  it("lists and pauses only the user's own schedules", async () => {
    mastra = new Mastra({ storage: new InMemoryStore() });
    const mine = await callTool<Schedule>(
      startSchedule,
      { cron: FUTURE_CRON, prompt: 'Mine.' },
      { mastra, agent },
    );
    const other = { threadId: 't-other', resourceId: 'r-other', agentId: 'chat' };
    const theirs = await callTool<ScheduleList>(listSchedules, {}, { mastra, agent: other });
    expect(theirs.schedules).toEqual([]);
    await expect(
      callTool<Schedule>(stopSchedule, { scheduleId: mine.id }, { mastra, agent: other }),
    ).rejects.toThrow(/No schedule/);
    expect((await mastra.schedules.get(mine.id))?.status).toBe('active');
  });

  it("resumes only the user's own paused schedule (the monitor's Resume)", async () => {
    mastra = new Mastra({ storage: new InMemoryStore() });
    const mine = await callTool<Schedule>(
      startSchedule,
      { cron: FUTURE_CRON, prompt: 'Mine.' },
      { mastra, agent },
    );
    await mastra.schedules.pause(mine.id);
    const route = find(
      createControllerRoutes(deps()),
      '/agent-controller/schedules/:id/resume',
      'POST',
    );
    const call = async (resourceId: string) => {
      const out: { status?: number; body?: unknown } = {};
      await route.handler({
        json: (body: unknown, status?: number) =>
          Object.assign(out, { body, status: status ?? 200 }),
        req: { param: () => mine.id },
        get: (key: string) => (key === 'mastra' ? mastra : { get: () => resourceId }),
      });
      return out;
    };
    expect((await call('r-other')).status).toBe(404);
    expect((await mastra.schedules.get(mine.id))?.status).toBe('paused');
    const ok = await call(agent.resourceId);
    expect(ok.status).toBe(200);
    expect((await mastra.schedules.get(mine.id))?.status).toBe('active');
  });
});
