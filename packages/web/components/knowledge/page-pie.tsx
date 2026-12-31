'use client';

import { useContext } from 'react';
import { AgentLooks, BODY_COLORS, type Color } from '@/components/monitor/agent-face';
import { readersOf } from '@/lib/agent-controller/knowledge-readers';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

/** Agents that are not on the map, and everyone but the agent that is pointed at. */
const OTHERS = 'text-zinc-300 dark:text-zinc-600';

/** Reads by those that have a color on this screen, by id, and by all others. */
export type Shares = { reads: Record<string, number>; others: number };

type Slice = { id: string; color: Color | undefined; reads: number };

/**
 * The shares by color, the largest first: agents of one group have one color. Those without a
 * color on this screen come last, as one.
 */
function useSlices({ reads, others }: Shares): Slice[] {
  const looks = useContext(AgentLooks);
  const slices: Slice[] = [];
  let rest = others;
  for (const [id, count] of Object.entries(reads).sort(([, a], [, b]) => b - a)) {
    const color = looks.get(id)?.color;
    const same = slices.find((s) => s.color === color);
    if (!color) rest += count;
    else if (same) same.reads += count;
    else slices.push({ id, color, reads: count });
  }
  slices.sort((a, b) => b.reads - a.reads);
  return rest ? [...slices, { id: '', color: undefined, reads: rest }] : slices;
}

/** A page's shares, by agent. */
export const sharesOf = (page: Pick<MapPage, 'opens'> | undefined): Shares => ({
  reads: Object.fromEntries(
    readersOf(page ?? { opens: {} }).map((id) => [id, page?.opens[id]?.count ?? 0]),
  ),
  others: 0,
});

/** The color of the agent that read a page most. */
export const useTopColor = (page: Pick<MapPage, 'opens'> | undefined) =>
  useSlices(sharesOf(page))[0]?.color;

/**
 * A page as a pie of the agents that read it, each in its own color; a dashed ring when none
 * did. A dimmed one is a small gray ring instead of a faint pie, so it keeps its contrast.
 */
export function PagePie({
  shares,
  r,
  dim = false,
  only,
}: {
  shares: Shares;
  r: number;
  dim?: boolean;
  /** Only their shares are in color. */
  only?: ReadonlySet<string> | undefined;
}) {
  const slices = useSlices(shares);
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
  return slices.map(({ id, color, reads }) => {
    const to = from + (reads / total) * 2 * Math.PI;
    const d = `M0 0L${at(from)}A${r} ${r} 0 ${to - from > Math.PI ? 1 : 0} 1 ${at(to)}Z`;
    from = to;
    const props = {
      fill: 'currentColor',
      'data-share': id || 'others',
      className: color && (!only || only.has(id)) ? BODY_COLORS[color].className : OTHERS,
    };
    return slices.length === 1 ? (
      <circle key={id} r={r} {...props} />
    ) : (
      <g key={id} {...props}>
        <path d={d} strokeWidth={1.5} className="stroke-background" />
      </g>
    );
  });
}

/** The pie by itself, beside a page's name. */
export function PageDot({ page, className }: { page: Pick<MapPage, 'opens'>; className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="-12 -12 24 24" className={className}>
      <PagePie shares={sharesOf(page)} r={11} />
    </svg>
  );
}
