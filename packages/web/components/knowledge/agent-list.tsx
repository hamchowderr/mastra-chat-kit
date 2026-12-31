'use client';

import type { ReactNode } from 'react';
import { when } from '@/components/knowledge/page-details';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { useAgentLook } from '@/components/monitor/agent-face';
import type { MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

export type MapAgent = {
  id: string;
  name: string;
  status: MonitorStatus;
  tool?: string;
  /** How many pages it has read, and epoch ms of the last read. */
  pages: number;
  last?: number;
  /** The name of the page it has open. */
  open?: string;
};

export const pagesText = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'page' : 'pages'}`;

function Row({
  pressed,
  face,
  name,
  line,
  strong = false,
  pages,
  title,
  className,
  onPick,
  onPoint,
}: {
  pressed: boolean;
  face: ReactNode;
  name: string;
  line: string;
  strong?: boolean;
  pages: number;
  /** What the number of pages means. */
  title: string;
  className?: string;
  onPick: () => void;
  onPoint?: (on: boolean) => void;
}) {
  return (
    <li className="shrink-0">
      <button
        type="button"
        aria-pressed={pressed}
        onClick={onPick}
        onMouseEnter={() => onPoint?.(true)}
        onMouseLeave={() => onPoint?.(false)}
        onFocus={() => onPoint?.(true)}
        onBlur={() => onPoint?.(false)}
        className={cn(
          'flex min-h-11 w-full items-center gap-2 rounded-2xl py-1 pr-3.5 pl-1.5 text-left focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 lg:gap-3 lg:px-2.5 lg:py-1.5',
          pressed
            ? 'bg-[color-mix(in_oklab,var(--tint)_15%,var(--background))]'
            : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
          className,
        )}
      >
        {face}
        <span className="min-w-0 flex-1 leading-[1.3]">
          <span className="block font-semibold">{name}</span>
          <span
            className={cn(
              'hidden truncate text-[13.5px] lg:block',
              strong ? 'font-medium' : 'text-zinc-600 dark:text-zinc-300',
            )}
          >
            {line}
          </span>
        </span>
        <span
          title={title}
          className="hidden text-[13.5px] text-zinc-600 tabular-nums lg:block dark:text-zinc-300"
        >
          {pages.toLocaleString()}
          <span className="sr-only"> pages</span>
        </span>
      </button>
    </li>
  );
}

function AgentRow({
  agent,
  still,
  ...row
}: {
  agent: MapAgent;
  still: boolean;
  pressed: boolean;
  onPick: () => void;
  onPoint: (on: boolean) => void;
}) {
  const { color } = useAgentLook(agent.id);
  return (
    <Row
      {...row}
      face={
        <AgentAvatar
          status={agent.status}
          {...(agent.tool ? { tool: agent.tool } : {})}
          agentId={agent.id}
          size={44}
          still={still}
          full
        />
      }
      name={agent.name}
      line={
        agent.open
          ? `Reading ${agent.open}`
          : agent.last
            ? `Read ${when(agent.last)}`
            : 'Has read nothing yet'
      }
      strong={Boolean(agent.open)}
      pages={agent.pages}
      title="Pages it has read"
      className={tintClass(color)}
    />
  );
}

/** Everyone, then each agent: beside the map on a computer, in one row above it on a phone. */
export function AgentList({
  agents,
  pages,
  picked,
  still,
  onPick,
  onPoint,
}: {
  agents: MapAgent[];
  /** How many pages there are in all. */
  pages: number;
  picked: string | undefined;
  still: boolean;
  onPick: (agentId: string | undefined) => void;
  onPoint: (agentId: string | undefined) => void;
}) {
  const reading = agents.filter((a) => a.open).length;
  return (
    <nav aria-label="Agents" className="min-h-0 overflow-auto">
      <ul className="flex gap-0.5 px-3 py-0.5 lg:flex-col">
        <Row
          pressed={!picked}
          face={
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground font-semibold text-background lg:mx-0.5 lg:size-10">
              {agents.length}
            </span>
          }
          name="Everyone"
          line={reading ? `${reading} reading now` : 'All agents'}
          pages={pages}
          title="Pages in all"
          className={tintClass(undefined)}
          onPick={() => onPick(undefined)}
        />
        {agents.map((agent) => (
          <AgentRow
            key={agent.id}
            agent={agent}
            still={still}
            pressed={picked === agent.id}
            onPick={() => onPick(picked === agent.id ? undefined : agent.id)}
            onPoint={(on) => onPoint(on ? agent.id : undefined)}
          />
        ))}
      </ul>
    </nav>
  );
}
