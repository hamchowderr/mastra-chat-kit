'use client';

import { useContext } from 'react';
import { AgentLooks, BODIES, BODY_COLORS, FACES } from '@/components/monitor/agent-face';
import { cn } from '@/lib/utils';

/** Where up to three faces stand, by how many there are. */
const PLACES = [
  [[0, 0]],
  [
    [-48, 0],
    [48, 0],
  ],
  [
    [-48, 34],
    [48, 34],
    [0, -36],
  ],
] as const;

/**
 * A group of agents (bead mastra-chat-kit-m7r.14): up to three small faces in the group's own
 * shape and color, their eyes open while one of its agents reads. Gray without a look of its own.
 */
export function GroupFace({
  id,
  count,
  awake,
  size,
}: {
  id: string;
  count: number;
  awake: boolean;
  size: number;
}) {
  const look = useContext(AgentLooks).get(id);
  const shape = look?.shape ?? 'capsule';
  const { path, faceY } = BODIES.get(shape) ?? { path: '', faceY: 0 };
  const [scale, drop] = FACES[shape] ?? [1, faceY];
  return (
    <svg
      aria-hidden="true"
      viewBox="-112 -112 224 224"
      width={size}
      height={size}
      data-awake={awake ? '' : undefined}
      className={cn(
        look ? BODY_COLORS[look.color].className : 'text-zinc-500 dark:text-zinc-400',
        'shrink-0 overflow-visible',
      )}
    >
      {(PLACES[Math.min(count, 3) - 1] ?? PLACES[0]).map(([x, y]) => (
        <g
          key={`${x} ${y}`}
          transform={`translate(${x} ${y}) scale(${count > 1 ? 0.62 : 0.85})`}
          className="stroke-background"
        >
          <path d={path} fill="currentColor" strokeWidth={16} />
          <path
            d={awake ? 'M-32 -20v26M32 -20v26' : 'M-46 -8q14 16 28 0M18 -8q14 16 28 0'}
            transform={`translate(0 ${drop}) scale(${scale})`}
            strokeWidth={awake ? 19 : 12}
            strokeLinecap="round"
            fill="none"
          />
        </g>
      ))}
    </svg>
  );
}
