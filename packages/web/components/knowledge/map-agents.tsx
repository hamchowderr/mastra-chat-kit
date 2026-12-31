'use client';

import { type MapAgent, pagesText } from '@/components/knowledge/agent-list';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { BODY_COLORS, DIM, useAgentLook } from '@/components/monitor/agent-face';
import type { PlacedAgent } from '@/lib/agent-controller/knowledge-layout';
import type { Placed } from '@/lib/agent-controller/knowledge-names';
import { STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

// The agents of the knowledge map (bead mastra-chat-kit-m7r.13): each one's button, its bands to
// the pages it reads, and its lines to an open page.

/** Marks glide when the map changes, but not into their first places. */
export const GLIDE = 'transition-none duration-700 motion-safe:in-data-ready:transition-transform';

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
  const { color } = useAgentLook(agent.id);
  const width = Math.round(agent.r * 0.6);
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      opacity={opacity}
      className={cn(
        BODY_COLORS[color].className,
        'transition-opacity motion-reduce:transition-none',
      )}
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
  const { color } = useAgentLook(agent.id);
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
      className={cn(BODY_COLORS[color].className, kind === 'open' && 'open-line')}
    />
  );
}

export function AgentButton({
  agent,
  place,
  small,
  dim,
  pressed,
  stop,
  still,
  onPick,
  onPoint,
}: {
  agent: MapAgent;
  place: PlacedAgent;
  small: boolean;
  dim: boolean;
  pressed: boolean;
  stop: boolean;
  still: boolean;
  onPick: () => void;
  onPoint: (on: boolean) => void;
}) {
  const size = 2 * place.r + (small ? 8 : 12);
  return (
    <button
      type="button"
      tabIndex={stop ? 0 : -1}
      aria-pressed={pressed}
      aria-label={`${agent.name} on the map. ${STATUS_LABEL[agent.status]}. ${
        agent.open ? `Reading ${agent.open}. ` : ''
      }Has read ${pagesText(agent.pages)}`}
      data-agent-id={agent.id}
      data-dim={dim ? '' : undefined}
      onClick={onPick}
      onMouseEnter={() => onPoint(true)}
      onMouseLeave={() => onPoint(false)}
      onFocus={() => onPoint(true)}
      onBlur={() => onPoint(false)}
      className={cn(
        GLIDE,
        'absolute top-0 left-0 grid place-items-center rounded-full bg-background/85 focus-visible:outline-2 focus-visible:outline-ring',
        pressed && 'outline-2 outline-foreground',
      )}
      style={{
        width: size,
        height: size,
        transform: `translate(${place.x - size / 2}px, ${place.y - size / 2}px)`,
      }}
    >
      <span aria-hidden className="grid" style={dim ? { opacity: DIM } : undefined}>
        <AgentAvatar
          status={agent.status}
          {...(agent.tool ? { tool: agent.tool } : {})}
          agentId={agent.id}
          size={place.r * 2.1}
          still={still}
          full
        />
      </span>
    </button>
  );
}
