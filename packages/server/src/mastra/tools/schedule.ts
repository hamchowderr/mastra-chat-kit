import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { scheduleView, toScheduleView } from '../lib/schedule-view';
import { resolveTimeZone } from '../lib/turn-context';

/**
 * # Schedules (controller parity)
 *
 * Wraps Mastra's native `mastra.schedules` service — persisted agent schedules — as
 * three agent tools, mirroring the official template-agent-harness `schedule-tools.ts`:
 *
 *  - `start_schedule` — create a schedule that fires the chat agent with a prompt into
 *    THIS conversation's thread: recurring (`cron`, optionally until `endAt`) or once
 *    (`runAt`, core 1.83). A cron is read in the user's time zone. Returns a stable id.
 *  - `stop_schedule`  — pause a schedule by id (reversible; the row survives).
 *  - `list_schedules` — read the user's schedules (read-only).
 *
 * Each user sees and pauses only their own: a schedule carries the resource id of the
 * conversation it posts into, and both list and stop check it.
 *
 * Persistence + firing are free: `mastra.schedules.create()` writes the row to
 * the shared libSQL `schedules` store (so it survives a restart) and lazily
 * starts the scheduler + agent-schedule workers; on the next boot the core
 * detects the persisted agent-schedule rows and resumes ticking. No explicit
 * `scheduler` config is required.
 *
 * `ctx.mastra` is the registered Mastra instance (chatAgent is registered on it),
 * so `ctx.mastra.schedules` is the same service the `/agent-controller/schedules` route
 * reads. Guarded: outside a Mastra-backed run (`ctx.mastra` absent) the tools
 * return a clear error rather than throwing an opaque one.
 */

/** Agent id the schedules target — must match the key `chatAgent` is registered under in index.ts. */
const AGENT_ID = 'chat';

/** An ISO 8601 time with its offset, for runAt / endAt. */
const isoTime = z
  .string()
  .datetime({ offset: true })
  .describe('An ISO 8601 date and time with its offset, e.g. "2027-01-05T09:00:00-08:00".');

/** start_schedule's input: a cadence (optionally ending) or a single time. */
export const startScheduleInput = z
  .object({
    cron: z
      .string()
      .optional()
      .describe(
        'A cron cadence in the user\'s time zone, e.g. "0 9 * * *" (daily at 09:00), "*/30 * * * *" (every 30 min). Leave out for a one-time schedule.',
      ),
    runAt: isoTime.optional().describe('Run once at this time instead of on a cadence.'),
    endAt: isoTime
      .optional()
      .describe('With cron only: stop after this time. Leave out to repeat until paused.'),
    prompt: z
      .string()
      .describe('The instruction to run each time the schedule fires (what the agent should do).'),
    name: z.string().optional().describe('Optional short label to distinguish this schedule.'),
  })
  .refine((v) => Boolean(v.cron) !== Boolean(v.runAt), {
    message: 'Give either cron (repeating) or runAt (once), not both.',
  })
  .refine((v) => !v.endAt || v.cron, { message: 'endAt goes with cron only.' });

export const startSchedule = createTool({
  id: 'start_schedule',
  description:
    'Create a schedule that runs a prompt later and posts the result into THIS conversation. For something that repeats ("every morning…", "remind me every hour…", "check X daily…"), give a cron cadence, and endAt if it should stop on a date ("every day until Friday"). For something that happens once ("remind me at 3pm", "tomorrow at 9, check…"), give runAt instead. Returns a schedule id the user can later pause with stop_schedule.',
  inputSchema: startScheduleInput,
  outputSchema: scheduleView,
  execute: async ({ cron, runAt, endAt, prompt, name }, ctx) => {
    const schedules = ctx?.mastra?.schedules;
    const threadId = ctx?.agent?.threadId;
    const resourceId = ctx?.agent?.resourceId;
    if (!schedules) {
      throw new Error('Scheduling is unavailable in this context (no Mastra instance).');
    }
    if (!threadId || !resourceId) {
      throw new Error('A conversation thread is required to create a schedule.');
    }
    const timing = runAt
      ? { runAt: new Date(runAt) }
      : {
          cron: cron as string,
          timezone: resolveTimeZone(ctx?.requestContext),
          ...(endAt ? { endAt: new Date(endAt) } : {}),
        };
    const created = await schedules.create({
      agentId: AGENT_ID,
      ...timing,
      prompt,
      threadId,
      resourceId,
      ...(name ? { name } : {}),
    });
    return toScheduleView(created);
  },
});

export const stopSchedule = createTool({
  id: 'stop_schedule',
  description:
    'Pause a schedule by id (from start_schedule or list_schedules). The schedule stops firing but is kept, so it can be resumed later. Call this when the user wants to stop or cancel a scheduled task.',
  inputSchema: z.object({
    scheduleId: z.string().describe('The schedule id to pause.'),
  }),
  outputSchema: scheduleView,
  execute: async ({ scheduleId }, ctx) => {
    const schedules = ctx?.mastra?.schedules;
    if (!schedules) {
      throw new Error('Scheduling is unavailable in this context (no Mastra instance).');
    }
    // Only the user's own: another user's id reads as unknown.
    // biome-ignore lint/suspicious/noExplicitAny: AnySchedule union
    const found = (await schedules.get(scheduleId)) as any;
    if (!found?.agentId || found.resourceId !== ctx?.agent?.resourceId) {
      throw new Error(`No schedule ${scheduleId} in this app.`);
    }
    const paused = await schedules.pause(scheduleId);
    return toScheduleView(paused);
  },
});

export const listSchedules = createTool({
  id: 'list_schedules',
  description:
    "List the user's schedules, with their ids, cadence or one-time run, end date, prompt, and status. Read-only — use it to tell the user what's scheduled or to find a schedule id to pause.",
  inputSchema: z.object({}),
  outputSchema: z.object({ schedules: z.array(scheduleView) }),
  execute: async (_input, ctx) => {
    const schedules = ctx?.mastra?.schedules;
    const resourceId = ctx?.agent?.resourceId;
    if (!schedules || !resourceId) {
      return { schedules: [] };
    }
    const rows = await schedules.list({ agentId: AGENT_ID, resourceId });
    // list() returns the mixed union; agent schedules carry an `agentId`.
    return {
      schedules: (Array.isArray(rows) ? rows : [])
        // biome-ignore lint/suspicious/noExplicitAny: AnySchedule union
        .filter((s: any) => s?.agentId)
        .map(toScheduleView),
    };
  },
});
