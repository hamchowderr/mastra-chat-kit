'use client';

import {
  CalendarCheckIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  ClockIcon,
  PauseIcon,
  RepeatIcon,
} from 'lucide-react';
import type { AgentControllerSchedule } from '@/lib/agent-controller/events';
import { cn } from '@/lib/utils';

/**
 * Schedules tab — the schedules (recurring or one-time) the controller agent has set up via its
 * native `mastra.schedules` tools (698.18). Read-only and agent-driven: the user
 * asks the agent to schedule/cancel something (start_schedule / stop_schedule),
 * and this panel reflects the result — no manual create/pause controls, matching
 * how the rest of the controller surfaces capabilities.
 *
 * The list is fetched from `/api/agent-controller/schedules` on mount and refetched when a
 * run settles (see `useAgentControllerChat.refreshSchedules`), so a schedule the agent
 * just created appears without a reload.
 */
export function WorkbenchSchedules({ schedules }: { schedules: AgentControllerSchedule[] }) {
  if (schedules.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <span className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <CalendarClockIcon className="size-4.5" />
        </span>
        <p className="text-pretty text-muted-foreground text-sm">
          No schedules yet. Ask the agent to run something on a timer — “remind me every morning to
          review the changelog”, or once — “at 3pm, check the deploy” — and it appears here.
        </p>
      </div>
    );
  }

  // Active first, then paused, then completed; within each, soonest next-fire first.
  const order = { active: 0, paused: 1, completed: 2 } as const;
  const sorted = [...schedules].sort((a, b) => {
    if (a.status !== b.status) return order[a.status] - order[b.status];
    return a.nextFireAt - b.nextFireAt;
  });

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto">
      <div className="flex items-center gap-2">
        <span className="flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary">
          <CalendarClockIcon className="size-3.5" />
        </span>
        <span className="font-medium text-sm">Schedules</span>
        <span className="ml-auto text-muted-foreground text-xs tabular-nums">{sorted.length}</span>
      </div>

      <div className="flex flex-col gap-2">
        {sorted.map((s) => (
          <ScheduleCard key={s.id} schedule={s} />
        ))}
      </div>
    </div>
  );
}

/** One schedule: its prompt, cadence or one-time run, end date, status, and next run. */
function ScheduleCard({ schedule }: { schedule: AgentControllerSchedule }) {
  const paused = schedule.status === 'paused';
  const completed = schedule.status === 'completed';
  return (
    // Outer radius (rounded-xl = 12px) − 8px padding → inner chips use rounded-md (6px).
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border border-border bg-card p-3 transition-opacity',
        (paused || completed) && 'opacity-70',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-pretty font-medium text-sm leading-snug">
          {schedule.name || schedule.prompt}
        </p>
        <StatusPill status={schedule.status} />
      </div>
      {/* Show the prompt as a secondary line only when a distinct name titled the card. */}
      {schedule.name && (
        <p className="line-clamp-2 text-pretty text-muted-foreground text-xs">{schedule.prompt}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
        {schedule.cron ? (
          <span
            className="flex items-center gap-1.5"
            title={schedule.timezone ? `Cron cadence, ${schedule.timezone}` : 'Cron cadence'}
          >
            <RepeatIcon className="size-3.5 shrink-0" />
            <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px]">
              {schedule.cron}
            </code>
          </span>
        ) : (
          schedule.runAt !== undefined && (
            <span className="flex items-center gap-1.5" title="Runs once">
              <CalendarCheckIcon className="size-3.5 shrink-0" />
              <span className="tabular-nums">once, {formatDate(schedule.runAt)}</span>
            </span>
          )
        )}
        {schedule.endAt !== undefined && (
          <span className="flex items-center gap-1.5" title="Stops after">
            <span className="tabular-nums">until {formatDate(schedule.endAt)}</span>
          </span>
        )}
        {schedule.status === 'active' && schedule.nextFireAt > 0 && (
          <span className="flex items-center gap-1.5" title="Next run">
            <ClockIcon className="size-3.5 shrink-0" />
            <span className="tabular-nums">next {formatRelative(schedule.nextFireAt)}</span>
          </span>
        )}
      </div>
    </div>
  );
}

/** Status chip: green reads as "live"; muted paused or done reads as "held". */
function StatusPill({ status }: { status: AgentControllerSchedule['status'] }) {
  const Icon =
    status === 'paused' ? PauseIcon : status === 'completed' ? CircleCheckIcon : RepeatIcon;
  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium text-[11px]',
        status === 'active'
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'bg-muted text-muted-foreground',
      )}
    >
      <Icon className="size-3" />
      {status === 'paused' ? 'Paused' : status === 'completed' ? 'Done' : 'Active'}
    </span>
  );
}

/** A schedule's date and time in the browser's locale, e.g. "Jan 5, 9:00 AM". */
function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Compact "in 3h" / "in 2d" style relative time from an epoch-ms timestamp. */
function formatRelative(epochMs: number): string {
  const diff = epochMs - Date.now();
  if (diff <= 0) return 'now';
  const mins = Math.round(diff / 60_000);
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours}h`;
  const days = Math.round(hours / 24);
  return `in ${days}d`;
}
