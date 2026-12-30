import { z } from 'zod';

/**
 * The flat, JSON-safe view of an agent schedule that the schedule tools return and the
 * Schedules panel shows (routes/controller.ts). Shared so both say the same thing.
 */
export const scheduleView = z.object({
  id: z.string(),
  /** The cadence; empty for a one-time schedule. */
  cron: z.string(),
  prompt: z.string(),
  /** `completed`: a one-time schedule that fired, or one past its end date. */
  status: z.enum(['active', 'paused', 'completed']),
  /** Epoch ms of the next planned fire (0 when paused, completed or unknown). */
  nextFireAt: z.number(),
  /** Epoch ms of the last fire, or null before the first. */
  lastFireAt: z.number().nullable(),
  /** A one-time schedule's time (epoch ms). */
  runAt: z.number().optional(),
  /** When a recurring schedule stops (epoch ms). */
  endAt: z.number().optional(),
  /** The IANA zone its cron is read in. */
  timezone: z.string().optional(),
  name: z.string().optional(),
  /** The conversation it posts into (the agent monitor shows a paused one on that thread). */
  threadId: z.string().optional(),
});
export type ScheduleView = z.infer<typeof scheduleView>;

const ms = (v: unknown): number | undefined =>
  typeof v === 'number' ? v : v instanceof Date ? v.getTime() : undefined;

// biome-ignore lint/suspicious/noExplicitAny: AgentSchedule from mastra.schedules (flat view)
export function toScheduleView(s: any): ScheduleView {
  const runAt = ms(s?.runAt);
  const endAt = ms(s?.endAt);
  return {
    id: String(s?.id ?? ''),
    cron: String(s?.cron ?? ''),
    prompt: String(s?.prompt ?? ''),
    status: s?.status === 'paused' ? 'paused' : s?.status === 'completed' ? 'completed' : 'active',
    nextFireAt: ms(s?.nextFireAt) ?? 0,
    lastFireAt: ms(s?.lastFireAt) ?? null,
    ...(runAt !== undefined ? { runAt } : {}),
    ...(endAt !== undefined ? { endAt } : {}),
    ...(s?.timezone ? { timezone: String(s.timezone) } : {}),
    ...(s?.name ? { name: String(s.name) } : {}),
    ...(s?.threadId ? { threadId: String(s.threadId) } : {}),
  };
}
