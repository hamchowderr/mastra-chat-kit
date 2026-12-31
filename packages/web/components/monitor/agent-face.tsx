import { SHAPES } from '@meowsora/bloub-core';
import { cn } from '@/lib/utils';

type ShapeId = (typeof SHAPES)[number]['id'];

/**
 * Body colors. Eyes and gaps are cut through the body, so the page shows in them: dark
 * bodies on a light page, light ones on a dark page. Each keeps 3:1 with the page even
 * dimmed (tests/agent-controller/agent-avatar.test.tsx).
 */
export const BODY_COLORS = {
  purple: {
    light: '#6D28D9',
    dark: '#A78BFA',
    className: 'text-[#6D28D9] dark:text-[#A78BFA]',
    inverse: 'text-[#A78BFA] dark:text-[#6D28D9]',
  },
  turquoise: {
    light: '#0F766E',
    dark: '#2DD4BF',
    className: 'text-[#0F766E] dark:text-[#2DD4BF]',
    inverse: 'text-[#2DD4BF] dark:text-[#0F766E]',
  },
  blue: {
    light: '#1D4ED8',
    dark: '#60A5FA',
    className: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    inverse: 'text-[#60A5FA] dark:text-[#1D4ED8]',
  },
  amber: {
    light: '#92400E',
    dark: '#FBBF24',
    className: 'text-[#92400E] dark:text-[#FBBF24]',
    inverse: 'text-[#FBBF24] dark:text-[#92400E]',
  },
  green: {
    light: '#166534',
    dark: '#4ADE80',
    className: 'text-[#166534] dark:text-[#4ADE80]',
    inverse: 'text-[#4ADE80] dark:text-[#166534]',
  },
  pink: {
    light: '#BE185D',
    dark: '#F472B6',
    className: 'text-[#BE185D] dark:text-[#F472B6]',
    inverse: 'text-[#F472B6] dark:text-[#BE185D]',
  },
  red: {
    light: '#B91C1C',
    dark: '#F87171',
    className: 'text-[#B91C1C] dark:text-[#F87171]',
    inverse: 'text-[#F87171] dark:text-[#B91C1C]',
  },
  brown: {
    light: '#713F12',
    dark: '#D6B88C',
    className: 'text-[#713F12] dark:text-[#D6B88C]',
    inverse: 'text-[#D6B88C] dark:text-[#713F12]',
  },
  orange: {
    light: '#9A3412',
    dark: '#FB923C',
    className: 'text-[#9A3412] dark:text-[#FB923C]',
    inverse: 'text-[#FB923C] dark:text-[#9A3412]',
  },
} as const;

/** How strongly a dimmed body shows. */
export const DIM = 0.72;

type Look = { shape: ShapeId; color: keyof typeof BODY_COLORS };

/**
 * Each agent's own bloub shape and color, so agents are told apart on sight (the owner's
 * choice, docs/agent-monitor.md). Keyed by agent id; an agent not listed here gets a look
 * picked from its id, so a host's own agents differ from each other too.
 */
export const AGENT_LOOKS: Record<string, Look> = {
  chat: { shape: 'squircle', color: 'purple' },
  code: { shape: 'hexagon', color: 'turquoise' },
  research: { shape: 'cloud', color: 'blue' },
  writer: { shape: 'flower', color: 'amber' },
  review: { shape: 'diamond', color: 'green' },
  data: { shape: 'pentagon', color: 'pink' },
};

const SPARE_LOOKS: Look[] = [
  { shape: 'spark', color: 'red' },
  { shape: 'ghost', color: 'purple' },
  { shape: 'droplet', color: 'turquoise' },
  { shape: 'capsule', color: 'pink' },
  { shape: 'pebble', color: 'brown' },
  { shape: 'octopus', color: 'orange' },
  { shape: 'triangle', color: 'orange' },
];

/** The look for an agent id: its own, or a stable pick from the spares. */
export function agentLook(agentId: string): Look {
  const own = AGENT_LOOKS[agentId];
  if (own) return own;
  let h = 0;
  for (const ch of agentId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return SPARE_LOOKS[h % SPARE_LOOKS.length] as Look;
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
  const { shape, color } = agentLook(agentId);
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
