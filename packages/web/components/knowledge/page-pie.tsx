'use client';

import { useContext } from 'react';
import { AgentLooks, BODY_COLORS, type Color } from '@/components/monitor/agent-face';
import { readersOf } from '@/lib/agent-controller/knowledge-readers';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

/** Agents that are not on the map, and everyone but the agent that is pointed at. */
const OTHERS = 'text-zinc-300 dark:text-zinc-600';

type Slice = { agentId: string; color: Color | undefined; reads: number };

/** Who read a page, the most first; those without a color on this screen come last, as one. */
function useSlices(page: Pick<MapPage, 'opens'>): Slice[] {
  const looks = useContext(AgentLooks);
  const slices: Slice[] = [];
  let others = 0;
  for (const agentId of readersOf(page)) {
    const reads = page.opens[agentId]?.count ?? 0;
    const color = looks.get(agentId)?.color;
    if (color) slices.push({ agentId, color, reads });
    else others += reads;
  }
  return others ? [...slices, { agentId: '', color: undefined, reads: others }] : slices;
}

/** The color of the agent that read a page most. */
export const useTopColor = (page: Pick<MapPage, 'opens'> | undefined) =>
  useSlices(page ?? { opens: {} })[0]?.color;

/**
 * A page as a pie of the agents that read it, each in its own color; a dashed ring when none
 * did. A dimmed one is a small gray ring instead of a faint pie, so it still stands out. In
 * SVG, its middle at 0 0.
 */
export function PagePie({
  page,
  r,
  dim = false,
  only,
}: {
  page: Pick<MapPage, 'opens'>;
  r: number;
  dim?: boolean;
  /** Only this agent's share is in color. */
  only?: string | undefined;
}) {
  const slices = useSlices(page);
  const total = slices.reduce((sum, { reads }) => sum + reads, 0);
  if (dim || !total) {
    const size = dim && total ? Math.max(3, r * 0.55) : r;
    const line = Math.min(2.5, size * 0.4);
    return (
      <circle
        r={size - line / 2}
        fill="none"
        strokeWidth={line}
        strokeDasharray={total ? undefined : '4 3'}
        className="stroke-zinc-500 dark:stroke-zinc-400"
      />
    );
  }
  let from = -Math.PI / 2;
  const at = (angle: number) =>
    `${(Math.cos(angle) * r).toFixed(2)} ${(Math.sin(angle) * r).toFixed(2)}`;
  return slices.map(({ agentId, color, reads }) => {
    const to = from + (reads / total) * 2 * Math.PI;
    const d = `M0 0L${at(from)}A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}Z`;
    from = to;
    const shared = {
      fill: 'currentColor',
      'data-share': agentId || 'others',
      className: color && (!only || only === agentId) ? BODY_COLORS[color].className : OTHERS,
    };
    return slices.length === 1 ? (
      <circle key={agentId} r={r} {...shared} />
    ) : (
      <g key={agentId} {...shared}>
        <path d={d} strokeWidth={1.5} className="stroke-background" />
      </g>
    );
  });
}

/** The pie by itself, beside a page's name. */
export function PageDot({ page, className }: { page: Pick<MapPage, 'opens'>; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="-12 -12 24 24" className={className}>
      <PagePie page={page} r={11} />
    </svg>
  );
}
