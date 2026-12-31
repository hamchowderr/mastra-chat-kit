'use client';

import { SearchIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { GroupFace } from '@/components/knowledge/group-face';
import { groupUnit, type MapAgent } from '@/components/knowledge/map-units';
import { when } from '@/components/knowledge/page-details';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { useAgentLook } from '@/components/monitor/agent-face';
import type { Group } from '@/lib/agent-controller/knowledge-view';
import { cn } from '@/lib/utils';

function Row({
  pressed,
  face,
  name,
  line,
  strong = false,
  count,
  of,
  className,
  onPick,
  onPoint,
}: {
  /** Missing where the row opens more rows. */
  pressed?: boolean;
  face: ReactNode;
  name: string;
  line: string;
  strong?: boolean;
  count: number;
  /** What the number counts. */
  of: 'pages it has read' | 'pages' | 'agents';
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
        <span className="hidden text-[13.5px] text-zinc-600 tabular-nums lg:block dark:text-zinc-300">
          {count.toLocaleString()}
          <span className="sr-only"> {of}</span>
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
      count={agent.pages}
      of="pages it has read"
      className={tintClass(color)}
    />
  );
}

function GroupRow({
  group,
  agents,
  onPick,
  onPoint,
}: {
  group: Group;
  agents: MapAgent[];
  onPick: () => void;
  onPoint: (on: boolean) => void;
}) {
  const { reading, count } = groupUnit(group, agents, false) as { reading: number; count: number };
  return (
    <Row
      face={<GroupFace id={group.id} count={count} awake={reading > 0} size={44} />}
      name={group.name}
      line={reading ? `${reading} reading now` : 'Not reading now'}
      strong={reading > 0}
      count={count}
      of="agents"
      onPick={onPick}
      onPoint={onPoint}
    />
  );
}

/** The most rows at once: past them, the search finds an agent. */
const ROWS = 40;

/**
 * Everyone, then each agent: beside the map on a computer, in one row above it on a phone.
 * With more agents than the map has places for, their groups, and a search for one agent.
 */
export function AgentList({
  agents,
  groups,
  group,
  pages,
  picked,
  still,
  onPick,
  onGroup,
  onPoint,
}: {
  agents: MapAgent[];
  /** Missing while every agent has a place on the map. */
  groups: Group[] | undefined;
  /** The one whose agents are listed. */
  group: Group | undefined;
  /** How many pages there are in all. */
  pages: number;
  picked: string | undefined;
  still: boolean;
  onPick: (agentId: string | undefined) => void;
  onGroup: (groupId: string) => void;
  /** An agent's or a group's id. */
  onPoint: (id: string | undefined) => void;
}) {
  const [question, setQuestion] = useState('');
  const asked = groups ? question.trim().toLowerCase() : '';
  const reading = agents.filter((a) => a.open).length;
  const listed = asked
    ? agents.filter((a) => a.name.toLowerCase().includes(asked))
    : groups
      ? (group?.members ?? []).flatMap((id) => agents.find((a) => a.id === id) ?? [])
      : agents;
  const rows = groups ? listed.slice(0, ROWS) : listed;
  const note =
    asked && !listed.length
      ? 'No agent has that name.'
      : rows.length < listed.length
        ? `${listed.length - rows.length} more. Type a name to find one.`
        : undefined;
  return (
    <>
      {groups && (
        <search className="px-3">
          <label className="flex items-center gap-2.5 rounded-xl bg-zinc-100 px-3.5 has-focus-visible:outline-2 has-focus-visible:outline-ring dark:bg-zinc-800">
            <SearchIcon aria-hidden className="size-4 shrink-0 text-zinc-600 dark:text-zinc-300" />
            <input
              type="search"
              autoComplete="off"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Find an agent"
              aria-label="Find an agent"
              className="h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600 dark:placeholder:text-zinc-300"
            />
          </label>
        </search>
      )}
      <nav aria-label="Agents" className="relative min-h-0 overflow-auto">
        <ul className="flex gap-0.5 px-3 py-0.5 lg:flex-col">
          {!asked && (
            <Row
              pressed={!picked && !group}
              face={
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-foreground font-semibold text-background lg:mx-0.5 lg:size-10">
                  {agents.length}
                </span>
              }
              name="Everyone"
              line={reading ? `${reading} reading now` : 'All agents'}
              count={pages}
              of="pages"
              className={tintClass(undefined)}
              onPick={() => onPick(undefined)}
            />
          )}
          {groups &&
            !group &&
            !asked &&
            groups.map((one) => (
              <GroupRow
                key={one.id}
                group={one}
                agents={agents}
                onPick={() => onGroup(one.id)}
                onPoint={(on) => onPoint(on ? one.id : undefined)}
              />
            ))}
          {rows.map((agent) => (
            <AgentRow
              key={agent.id}
              agent={agent}
              still={still}
              pressed={picked === agent.id}
              onPick={() => onPick(agent.id)}
              onPoint={(on) => onPoint(on ? agent.id : undefined)}
            />
          ))}
        </ul>
        {note && (
          <p role="status" className="px-5 py-2 text-[15px] text-zinc-600 dark:text-zinc-300">
            {note}
          </p>
        )}
      </nav>
    </>
  );
}
