'use client';

import { SHAPES } from '@meowsora/bloub-core';
import { useId } from 'react';
import { Bubble, HELPER_MARK, STATUS_LOOKS } from '@/components/monitor/status-marks';
import { ToolPicture } from '@/components/monitor/tool-picture';
import { type CommandSystem, toolMark } from '@/lib/agent-controller/tool-marks';
import { type MonitorStatus, STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

type ShapeId = (typeof SHAPES)[number]['id'];

/**
 * Body colors. Eyes and gaps are cut through the body, so the page shows in them: dark
 * bodies on a light page, light ones on a dark page. Each keeps 3:1 with the page even
 * dimmed (tests/agent-controller/agent-avatar.test.tsx).
 */
export const BODY_COLORS = {
  purple: { light: '#6D28D9', dark: '#A78BFA', className: 'text-[#6D28D9] dark:text-[#A78BFA]' },
  turquoise: { light: '#0F766E', dark: '#2DD4BF', className: 'text-[#0F766E] dark:text-[#2DD4BF]' },
  blue: { light: '#1D4ED8', dark: '#60A5FA', className: 'text-[#1D4ED8] dark:text-[#60A5FA]' },
  amber: { light: '#92400E', dark: '#FBBF24', className: 'text-[#92400E] dark:text-[#FBBF24]' },
  green: { light: '#166534', dark: '#4ADE80', className: 'text-[#166534] dark:text-[#4ADE80]' },
  pink: { light: '#BE185D', dark: '#F472B6', className: 'text-[#BE185D] dark:text-[#F472B6]' },
  red: { light: '#B91C1C', dark: '#F87171', className: 'text-[#B91C1C] dark:text-[#F87171]' },
  brown: { light: '#713F12', dark: '#D6B88C', className: 'text-[#713F12] dark:text-[#D6B88C]' },
  orange: { light: '#9A3412', dark: '#FB923C', className: 'text-[#9A3412] dark:text-[#FB923C]' },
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
const BODIES = new Map(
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
const FACES: Partial<Record<ShapeId, readonly [number, number]>> = {
  triangle: [0.8, 20],
  droplet: [0.68, 26],
  flower: [0.86, 4],
  spark: [0.72, 6],
};

// The calm motion the owner chose: the line takes 8 seconds a turn, reading eyes move every
// 2.6 seconds, an agent that waits on you sways about once a second. In the component, so a
// registry install needs no keyframes in the host's CSS (React puts it in the head once).
const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  .agent-avatar[data-moving] .aa-line { animation: aa-line 8s linear infinite }
  .agent-avatar[data-moving] .aa-read { animation: aa-read 10.4s ease-in-out infinite }
  .agent-avatar[data-moving] .aa-sway { animation: aa-sway 1.1s ease-in-out infinite }
  .agent-avatar[data-moving] .aa-blink { animation: aa-blink 4.1s linear infinite }
  .agent-avatar[data-moving] .aa-eye { transition: d .25s ease, stroke-width .25s ease }
  .agent-avatar[data-moving] .aa-grow { animation: aa-grow .3s ease-out }
}
@keyframes aa-line { to { stroke-dashoffset: -100 } }
@keyframes aa-read {
  0%, 22% { transform: translate(-20px, -3px) }
  25%, 47% { transform: translate(-10px, -3px) }
  50%, 72% { transform: translate(-2px, -3px) }
  75%, 97% { transform: translate(3px, -3px) }
  100% { transform: translate(-20px, -3px) }
}
@keyframes aa-sway {
  0%, 100% { transform: translateX(-11px) }
  50% { transform: translateX(11px) }
}
@keyframes aa-blink { 0%, 96%, 100% { transform: none } 98% { transform: scaleY(.15) } }
@keyframes aa-grow { from { transform: scale(0) } }
`;

/** An agent's body and open eyes, without a status: who did something, next to its name. */
export function AgentFace({ agentId, className }: { agentId: string; className?: string }) {
  const { shape, color } = agentLook(agentId);
  const { path, faceY } = BODIES.get(shape) ?? { path: '', faceY: 0 };
  const [scale, drop] = FACES[shape] ?? [1, faceY];
  return (
    <svg
      aria-hidden="true"
      viewBox="-112 -112 224 224"
      className={cn(BODY_COLORS[color].className, 'shrink-0', className)}
    >
      <path d={path} fill="currentColor" />
      <path
        d="M-32 -20v26M32 -20v26"
        transform={`translate(0 ${drop}) scale(${scale})`}
        className="stroke-background"
        strokeWidth={19}
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * An agent's status at a glance (bead mastra-chat-kit-0z6.3): a bloub body
 * (@meowsora/bloub-core, MIT) with eyes and one bubble at the lower right that both say the
 * status. While it works a line runs around the body, and the bubble shows the tool it uses,
 * or a small second agent while a helper works for it.
 * Every status has a text label for screen readers. `still` (the page's Pause Motion
 * button) and the system's reduced-motion setting stop all movement.
 */
export function AgentAvatar({
  status,
  agentId = 'chat',
  tool,
  helper = false,
  system,
  size = 56,
  still = false,
  className,
}: {
  status: MonitorStatus;
  /** Picks the agent's own shape and color (AGENT_LOOKS). */
  agentId?: string;
  /** The tool it is using, shown in the bubble while it works. */
  tool?: string | undefined;
  /** Another agent is working for it. */
  helper?: boolean;
  /** Where the agent's commands run. */
  system?: CommandSystem | undefined;
  size?: number;
  still?: boolean;
  className?: string;
}) {
  const id = useId();
  const { shape, color } = agentLook(agentId);
  const { path, faceY } = BODIES.get(shape) ?? { path: '', faceY: 0 };
  const look = STATUS_LOOKS[status];
  const working = status === 'working';
  const using = working && tool ? toolMark(tool) : undefined;
  const helped = working && (helper || (using?.kind === 'icon' && using.icon === 'helper'));
  const empty = status === 'no-signal';
  const bubble = Boolean(look.mark || using || helped);
  const [faceScale, faceDrop] = FACES[shape] ?? [1, faceY];

  const eyes = (stroke: string) => (
    <g transform={`translate(0 ${faceDrop}) scale(${faceScale})`}>
      <g className={working ? 'aa-read' : undefined}>
        {[-32, 32].map((x) => (
          <g key={x} transform={`translate(${x} -8)`}>
            <g className={status === 'working' || status === 'needs-you' ? 'aa-blink' : undefined}>
              {look.eyes.curves.map((d, i) => (
                <path
                  // biome-ignore lint/suspicious/noArrayIndexKey: always the same two curves
                  key={i}
                  className="aa-eye"
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={look.eyes.width}
                  strokeLinecap="round"
                />
              ))}
            </g>
          </g>
        ))}
      </g>
    </g>
  );

  return (
    <span
      role="img"
      aria-label={STATUS_LABEL[status]}
      data-moving={still ? undefined : ''}
      className={cn('agent-avatar inline-flex shrink-0', BODY_COLORS[color].className, className)}
      style={{ width: size, height: size }}
    >
      <style href="agent-avatar" precedence="default">
        {MOTION}
      </style>
      <svg aria-hidden="true" viewBox="-138 -138 284 284" className="size-full overflow-visible">
        <mask id={id} maskUnits="userSpaceOnUse" x="-150" y="-150" width="310" height="310">
          <rect x="-150" y="-150" width="310" height="310" fill="#fff" />
          {!empty && eyes('#000')}
          {bubble && <circle cx="88" cy="88" r="62" fill="#000" />}
        </mask>
        <g className={status === 'needs-you' ? 'aa-sway' : undefined}>
          <g mask={`url(#${id})`} opacity={look.dim ? DIM : undefined}>
            <path
              d={path}
              fill={empty ? 'none' : 'currentColor'}
              stroke="currentColor"
              strokeWidth={empty ? 13 : 0}
            />
            {empty && eyes('currentColor')}
            {working && (
              <path
                className="aa-line"
                d={path}
                transform="scale(1.2)"
                pathLength={100}
                fill="none"
                stroke="currentColor"
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray="30 20"
              />
            )}
          </g>
          {bubble && (
            <g transform="translate(88 88) scale(1.07)">
              {/* Keyed, so a new mark grows in. */}
              <g className="aa-grow" key={helped ? 'helper' : (tool ?? status)}>
                {helped ? (
                  <Bubble>{HELPER_MARK}</Bubble>
                ) : using ? (
                  <Bubble tint="#FFFFFF">
                    <ToolPicture mark={using} system={system} />
                  </Bubble>
                ) : (
                  <Bubble tint={look.tint}>{look.mark}</Bubble>
                )}
              </g>
            </g>
          )}
        </g>
      </svg>
    </span>
  );
}
