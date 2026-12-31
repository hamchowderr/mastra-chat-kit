'use client';

import { AgentTiles } from '@/components/app/agent-tiles';
import { PageName } from '@/components/app/app-frame';
import { AgentMonitor } from '@/components/monitor/agent-monitor';

/** Every agent, awake or asleep, and below them what they are doing. */
export function AgentsPage() {
  return (
    <AgentMonitor
      title="What they are doing"
      className="mx-0 max-w-none px-5 py-4 sm:px-5 sm:py-4 lg:px-8 lg:py-6"
      top={(monitor) => (
        <div className="mb-4 flex flex-col gap-4">
          <PageName>Agents</PageName>
          <AgentTiles {...monitor} />
        </div>
      )}
    />
  );
}
