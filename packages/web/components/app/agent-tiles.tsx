'use client';

import { agentState, agentsOf } from '@/components/knowledge/use-map-agents';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import type { MonitorView } from '@/components/monitor/agent-monitor';
import { runsOf } from '@/lib/agent-controller/knowledge-readers';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import { STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';

/**
 * A tile for every agent there is, awake or asleep, with what it is doing now. Small on a phone,
 * so that what an agent asks is still on the first screen.
 */
export function AgentTiles({ cards, connected, still }: MonitorView) {
  const agents = agentsOf(
    cards.map((c) => ({ id: c.agentId })),
    useSpecialists(),
  );
  return (
    <ul
      aria-label="Agents"
      className="grid grid-cols-2 gap-2 md:gap-3 md:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]"
    >
      {agents.map(({ id, name }) => {
        const run = runsOf(cards, id)[0];
        const { status, tool } =
          run || !connected ? agentState(cards, id, connected) : { status: 'sleeping' as const };
        return (
          <li
            key={id}
            className="flex min-w-0 items-center gap-2 rounded-2xl border bg-card p-2 md:flex-col md:items-start md:gap-3 md:p-4"
          >
            <AgentAvatar
              status={status}
              {...(tool ? { tool } : {})}
              agentId={id}
              size={64}
              still={still}
              className="max-md:size-9!"
              full
            />
            <div className="min-w-0 max-w-full">
              <h2 className="truncate font-semibold max-md:text-sm">{name}</h2>
              <p className="text-muted-foreground text-xs max-md:truncate md:line-clamp-2 md:text-sm">
                {!connected
                  ? 'Connecting…'
                  : run
                    ? `${STATUS_LABEL[status]}: ${run.title}`
                    : 'Not working now'}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
