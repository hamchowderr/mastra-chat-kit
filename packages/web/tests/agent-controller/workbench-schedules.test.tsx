import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WorkbenchSchedules } from '@/components/chat/workbench-schedules';
import type { AgentControllerSchedule } from '@/lib/agent-controller/events';

// The Schedules panel renders the controller agent's recurring schedules (native
// mastra.schedules), fetched from /api/agent-controller/schedules. Read-only + agent-driven.
describe('WorkbenchSchedules — recurring schedules panel', () => {
  it('shows an empty state with no schedules', () => {
    render(<WorkbenchSchedules schedules={[]} />);
    expect(screen.getByText(/No schedules yet/i)).toBeInTheDocument();
  });

  it('renders a schedule card with its cron, prompt, and active status', () => {
    const schedules: AgentControllerSchedule[] = [
      {
        id: 'agent_standup',
        cron: '0 9 * * *',
        prompt: 'Post the daily standup summary.',
        status: 'active',
        nextFireAt: Date.now() + 3 * 60 * 60 * 1000, // ~in 3h
        name: 'Standup',
      },
    ];
    render(<WorkbenchSchedules schedules={schedules} />);
    expect(screen.getByText('Standup')).toBeInTheDocument();
    expect(screen.getByText('Post the daily standup summary.')).toBeInTheDocument();
    expect(screen.getByText('0 9 * * *')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    // Relative next-run hint is shown for active schedules.
    expect(screen.getByText(/next in \d+[mhd]/)).toBeInTheDocument();
  });

  it('marks paused schedules and hides their next-run time', () => {
    const schedules: AgentControllerSchedule[] = [
      {
        id: 'agent_paused',
        cron: '*/30 * * * *',
        prompt: 'Check the deploy status.',
        status: 'paused',
        nextFireAt: 0,
      },
    ];
    render(<WorkbenchSchedules schedules={schedules} />);
    expect(screen.getByText('Paused')).toBeInTheDocument();
    // No name → the prompt titles the card; no "next" hint for a paused schedule.
    expect(screen.getByText('Check the deploy status.')).toBeInTheDocument();
    expect(screen.queryByText(/next in/)).not.toBeInTheDocument();
  });

  it('shows a one-time schedule with its time, and a finished one as done', () => {
    const runAt = Date.UTC(2027, 0, 5, 17, 0);
    const schedules: AgentControllerSchedule[] = [
      {
        id: 'agent_once',
        cron: '',
        prompt: 'Renew the domain.',
        status: 'active',
        nextFireAt: runAt,
        runAt,
      },
      {
        id: 'agent_done',
        cron: '',
        prompt: 'Check the deploy.',
        status: 'completed',
        nextFireAt: 0,
        runAt: runAt - 86_400_000,
      },
    ];
    render(<WorkbenchSchedules schedules={schedules} />);
    expect(screen.getAllByText(/^once, /)).toHaveLength(2);
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('shows when a recurring schedule stops', () => {
    const endAt = Date.UTC(2027, 0, 9, 17, 0);
    render(
      <WorkbenchSchedules
        schedules={[
          {
            id: 'agent_bounded',
            cron: '0 9 * * *',
            prompt: 'Daily check.',
            status: 'active',
            nextFireAt: Date.now() + 3_600_000,
            endAt,
            timezone: 'America/Los_Angeles',
          },
        ]}
      />,
    );
    expect(screen.getByText(/^until /)).toBeInTheDocument();
    expect(screen.getByTitle('Cron cadence, America/Los_Angeles')).toBeInTheDocument();
  });
});
