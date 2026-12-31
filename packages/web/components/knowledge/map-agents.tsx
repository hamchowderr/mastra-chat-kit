'use client';

import { useContext } from 'react';
import { GroupFace } from '@/components/knowledge/group-face';
import { pagesText, type Unit } from '@/components/knowledge/map-units';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { AgentLooks, BODY_COLORS, DIM } from '@/components/monitor/agent-face';
import type { PlacedAgent } from '@/lib/agent-controller/knowledge-layout';
import type { Placed } from '@/lib/agent-controller/knowledge-names';
import { STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

// The agents of the knowledge map (beads mastra-chat-kit-m7r.13 and .14), or groups of them: each one's button, its bands to
// the pages it reads, and its lines to an open page.

/** Marks glide when the map changes, but not into their first places. */
export const GLIDE = 'transition-none duration-700 motion-safe:in-data-ready:transition-transform';

/** The color of an agent or a group on this screen. The last groups, as one, have none. */
function useColorClass(id: string): string {
  const look = useContext(AgentLooks).get(id);
  return look ? BODY_COLORS[look.color].className : 'text-zinc-500 dark:text-zinc-400';
}

/** From one mark's edge to another's. */
export function between(a: Placed, b: Placed): string {
  const far = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const on = (p: Placed, by: number) =>
    `${(p.x + ((b.x - a.x) / far) * by).toFixed(1)} ${(p.y + ((b.y - a.y) / far) * by).toFixed(1)}`;
  return `M${on(a, a.r + 6)}L${on(b, -b.r - 4)}`;
}

/** An agent's part of the map: a pale band to each page it reads. */
export function Land({
  agent,
  pages,
  opacity,
}: {
  agent: PlacedAgent;
  pages: Placed[];
  opacity: number;
}) {
  const color = useColorClass(agent.id);
  const width = Math.round(agent.r * 0.6);
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      opacity={opacity}
      className={cn(color, 'transition-opacity motion-reduce:transition-none')}
    >
      {pages.map(({ x, y, r }) => (
        <g key={`${x} ${y}`}>
          <path d={`M${agent.x} ${agent.y}L${x} ${y}`} strokeWidth={width} />
          <path d={`M${x} ${y}h.01`} strokeWidth={2 * r + 12} />
        </g>
      ))}
      <path d={`M${agent.x} ${agent.y}h.01`} strokeWidth={2 * agent.r + 28} />
    </g>
  );
}

export function Line({
  agent,
  page,
  kind,
  still,
}: {
  agent: PlacedAgent;
  page: Placed & { id: string };
  kind: 'open' | 'reads';
  still: boolean;
}) {
  const color = useColorClass(agent.id);
  return (
    <path
      d={between(agent, page)}
      data-testid={`${kind}-line`}
      data-agent={agent.id}
      data-page={page.id}
      data-moving={still ? undefined : ''}
      fill="none"
      stroke="currentColor"
      strokeWidth={kind === 'open' ? 3 : 4}
      strokeLinecap="round"
      strokeDasharray={kind === 'open' ? '1 9' : undefined}
      className={cn(color, kind === 'open' && 'open-line')}
    />
  );
}

/** What the button says to a screen reader. */
function labelOf(unit: Unit): string {
  if (unit.kind === 'next') return `Next agents of this group. ${unit.left} are not on the map`;
  if (unit.kind === 'group') {
    const { count, reading } = unit;
    return `${unit.name} on the map. ${count} ${count === 1 ? 'agent' : 'agents'}${
      reading ? `, ${reading} reading now` : ''
    }. Open the group`;
  }
  const { agent } = unit;
  return `${agent.name} on the map. ${STATUS_LABEL[agent.status]}. ${
    agent.open ? `Reading ${agent.open}. ` : ''
  }Has read ${pagesText(agent.pages)}`;
}

export function UnitButton({
  unit,
  place,
  small,
  dim,
  pressed,
  stop,
  still,
  onOpen,
  onPoint,
}: {
  unit: Unit;
  place: PlacedAgent;
  small: boolean;
  dim: boolean;
  pressed: boolean;
  stop: boolean;
  still: boolean;
  onOpen: () => void;
  onPoint: (on: boolean) => void;
}) {
  const size = 2 * place.r + (small ? 8 : 12);
  return (
    <button
      type="button"
      tabIndex={stop ? 0 : -1}
      {...(unit.kind === 'agent' ? { 'aria-pressed': pressed } : {})}
      aria-label={labelOf(unit)}
      data-unit-id={unit.id}
      data-dim={dim ? '' : undefined}
      onClick={onOpen}
      onMouseEnter={() => onPoint(true)}
      onMouseLeave={() => onPoint(false)}
      // Not when a closed card gives the focus back after a click.
      onFocus={(e) => e.target.matches(':focus-visible') && onPoint(true)}
      onBlur={() => onPoint(false)}
      className={cn(
        GLIDE,
        'absolute top-0 left-0 grid place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring',
        unit.kind === 'next' ? 'bg-zinc-100 dark:bg-zinc-800' : 'bg-background/85',
        pressed && 'outline-2 outline-foreground',
      )}
      style={{
        width: size,
        height: size,
        transform: `translate(${place.x - size / 2}px, ${place.y - size / 2}px)`,
      }}
    >
      <span aria-hidden className="grid" style={dim ? { opacity: DIM } : undefined}>
        {unit.kind === 'next' ? (
          <span className="font-semibold tabular-nums">+{unit.left}</span>
        ) : unit.kind === 'group' ? (
          <GroupFace
            id={unit.id}
            count={unit.count}
            awake={unit.reading > 0}
            size={place.r * 2.1}
          />
        ) : (
          <AgentAvatar
            status={unit.agent.status}
            {...(unit.agent.tool ? { tool: unit.agent.tool } : {})}
            agentId={unit.id}
            size={place.r * 2.1}
            still={still}
            full
          />
        )}
      </span>
    </button>
  );
}
