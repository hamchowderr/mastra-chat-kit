'use client';

import { SHAPES } from '@meowsora/bloub-core';
import { createContext, useContext } from 'react';
import { useAgentSeat, useAgentSeats } from '@/lib/agent-controller/agent-seats';
import { cn } from '@/lib/utils';

type ShapeId = (typeof SHAPES)[number]['id'];

/**
 * Body colors, picked by measuring every pair, also as red-green color blindness shows them.
 * Eyes and gaps are cut through the body, so the page shows in them: dark bodies on a light
 * page, light ones on a dark page. Each keeps 3:1 with the page even dimmed
 * (tests/agent-controller/agent-looks.test.ts, agent-avatar.test.tsx). The order is part of
 * every agent's look: never reorder.
 */
export const BODY_COLORS = {
  violet: {
    light: '#7B4AFA',
    dark: '#A65DFE',
    className: 'text-[#7B4AFA] dark:text-[#A65DFE]',
    inverse: 'text-[#A65DFE] dark:text-[#7B4AFA]',
  },
  sky: {
    light: '#1F6FB3',
    dark: '#36DEDE',
    className: 'text-[#1F6FB3] dark:text-[#36DEDE]',
    inverse: 'text-[#36DEDE] dark:text-[#1F6FB3]',
  },
  blue: {
    light: '#1505EB',
    dark: '#3B93D5',
    className: 'text-[#1505EB] dark:text-[#3B93D5]',
    inverse: 'text-[#3B93D5] dark:text-[#1505EB]',
  },
  amber: {
    light: '#975C17',
    dark: '#FEDE23',
    className: 'text-[#975C17] dark:text-[#FEDE23]',
    inverse: 'text-[#FEDE23] dark:text-[#975C17]',
  },
  green: {
    light: '#077952',
    dark: '#2ACD1B',
    className: 'text-[#077952] dark:text-[#2ACD1B]',
    inverse: 'text-[#2ACD1B] dark:text-[#077952]',
  },
  magenta: {
    light: '#D415CD',
    dark: '#FB2EC8',
    className: 'text-[#D415CD] dark:text-[#FB2EC8]',
    inverse: 'text-[#FB2EC8] dark:text-[#D415CD]',
  },
  red: {
    light: '#E61346',
    dark: '#FF3B30',
    className: 'text-[#E61346] dark:text-[#FF3B30]',
    inverse: 'text-[#FF3B30] dark:text-[#E61346]',
  },
  navy: {
    light: '#0C336A',
    dark: '#DCEEFF',
    className: 'text-[#0C336A] dark:text-[#DCEEFF]',
    inverse: 'text-[#DCEEFF] dark:text-[#0C336A]',
  },
  olive: {
    light: '#3F3D01',
    dark: '#678E45',
    className: 'text-[#3F3D01] dark:text-[#678E45]',
    inverse: 'text-[#678E45] dark:text-[#3F3D01]',
  },
  wine: {
    light: '#6B0541',
    dark: '#FAA77A',
    className: 'text-[#6B0541] dark:text-[#FAA77A]',
    inverse: 'text-[#FAA77A] dark:text-[#6B0541]',
  },
  mauve: {
    light: '#944F89',
    dark: '#B77094',
    className: 'text-[#944F89] dark:text-[#B77094]',
    inverse: 'text-[#B77094] dark:text-[#944F89]',
  },
  grape: {
    light: '#6302A8',
    dark: '#D49CFC',
    className: 'text-[#6302A8] dark:text-[#D49CFC]',
    inverse: 'text-[#D49CFC] dark:text-[#6302A8]',
  },
} as const;

/** How strongly a dimmed body shows. */
export const DIM = 0.72;

export type Color = keyof typeof BODY_COLORS;
export type Look = { shape: ShapeId; color: Color };

const COLORS = Object.keys(BODY_COLORS) as Color[];

/**
 * Bloub's shapes that stay apart at a small size: its circle and pebble look like the hexagon
 * and the squircle there. The order is part of every agent's look: never reorder.
 */
const FORMS: ShapeId[] = [
  'squircle',
  'hexagon',
  'cloud',
  'flower',
  'diamond',
  'pentagon',
  'spark',
  'ghost',
  'droplet',
  'capsule',
  'octopus',
  'triangle',
];

/** How many agents get a look nobody else has. */
export const LOOKS = FORMS.length * COLORS.length;

/**
 * The look of a seat (lib/agent-controller/agent-seats.ts). The first twelve share neither
 * shape nor color; every next twelve wear the same shapes in colors moved one on.
 */
export function seatLook(seat: number): Look {
  const n = COLORS.length;
  return {
    shape: FORMS[seat % n] as ShapeId,
    color: COLORS[(seat + Math.floor(seat / n)) % n] as Color,
  };
}

/** A look from a saved seat; without one, a steady pick from the agent's id. */
function lookOf(agentId: string, seat: number | undefined): Look {
  if (seat !== undefined) return seatLook(seat);
  let h = 0;
  for (const ch of agentId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return seatLook(h % LOOKS);
}

/**
 * Looks for agents drawn together, at most twelve: each keeps its own, and one whose shape
 * or color an earlier agent already has takes a free one, so none repeats.
 */
export function apartLooks(looks: Look[]): Look[] {
  const apart = <T,>(all: T[], own: T[]): T[] => {
    const free = all.filter((one) => !own.includes(one));
    return own.map((one, i) => (own.indexOf(one) === i ? one : (free.shift() ?? one)));
  };
  const colors = apart(
    COLORS,
    looks.map((l) => l.color),
  );
  return apart(
    FORMS,
    looks.map((l) => l.shape),
  ).map((shape, i) => ({ shape, color: colors[i] as Color }));
}

/** Looks that count inside a screen, by agent id, before the agents' own. */
export const AgentLooks = createContext<ReadonlyMap<string, Look>>(new Map());

/** The looks of agents drawn together, for `AgentLooks`. */
export function useApartLooks(agentIds: string[]): ReadonlyMap<string, Look> {
  const seats = useAgentSeats(agentIds);
  const looks = apartLooks(agentIds.map((id, i) => lookOf(id, seats[i])));
  return new Map(agentIds.flatMap((id, i) => (looks[i] ? [[id, looks[i]]] : [])));
}

/** An agent's look: the screen's (`AgentLooks`), else its own. */
export function useAgentLook(agentId: string): Look {
  const seat = useAgentSeat(agentId);
  return useContext(AgentLooks).get(agentId) ?? lookOf(agentId, seat);
}

/** Bloub's outlines as SVG paths, with the widest point at most 108 from the middle. */
export const BODIES = new Map(
  SHAPES.map(({ id, radii, faceY = 0 }) => {
    const scale = 100 / Math.max(1, Math.max(...radii) / 1.08);
    const step = radii.length / 128;
    const points = Array.from({ length: 128 }, (_, i) => {
      const angle = (i / 128) * 2 * Math.PI;
      const r = (radii[Math.round(i * step)] ?? 1) * scale;
      return `${(r * Math.cos(angle)).toFixed(1)} ${(r * Math.sin(angle)).toFixed(1)}`;
    });
    return [id as string, { path: `M${points.join('L')}Z`, faceY: faceY * scale }] as const;
  }),
);

/** Narrow shapes get smaller, lower eyes: scale, then the drop. */
export const FACES: Partial<Record<ShapeId, readonly [number, number]>> = {
  triangle: [0.8, 20],
  droplet: [0.68, 26],
  flower: [0.86, 4],
  spark: [0.72, 6],
};

/**
 * An agent's body and open eyes, without a status: who did something, or who to talk to,
 * next to its name. `inverse` is for a face on the inverted fill (`bg-foreground`): it takes
 * the other theme's body color, so it keeps its contrast there, and the fill shows in the eyes.
 */
export function AgentFace({
  agentId,
  inverse = false,
  className,
}: {
  agentId: string;
  inverse?: boolean;
  className?: string;
}) {
  const { shape, color } = useAgentLook(agentId);
  const { path, faceY } = BODIES.get(shape) ?? { path: '', faceY: 0 };
  const [scale, drop] = FACES[shape] ?? [1, faceY];
  return (
    <svg
      aria-hidden="true"
      viewBox="-112 -112 224 224"
      className={cn(BODY_COLORS[color][inverse ? 'inverse' : 'className'], 'shrink-0', className)}
    >
      <path d={path} fill="currentColor" />
      <path
        d="M-32 -20v26M32 -20v26"
        transform={`translate(0 ${drop}) scale(${scale})`}
        className={inverse ? 'stroke-foreground' : 'stroke-background'}
        strokeWidth={19}
        strokeLinecap="round"
      />
    </svg>
  );
}
