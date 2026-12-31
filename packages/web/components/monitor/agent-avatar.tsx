'use client';

import { useId } from 'react';
import { BODIES, BODY_COLORS, DIM, FACES, useAgentLook } from '@/components/monitor/agent-face';
import { Bubble, HELPER_MARK, STATUS_LOOKS } from '@/components/monitor/status-marks';
import { ToolPicture } from '@/components/monitor/tool-picture';
import { type CommandSystem, toolMark } from '@/lib/agent-controller/tool-marks';
import { type MonitorStatus, STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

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
  full = false,
  className,
}: {
  status: MonitorStatus;
  /** Picks the agent's own shape and color (useAgentLook). */
  agentId?: string;
  /** The tool it is using, shown in the bubble while it works. */
  tool?: string | undefined;
  /** Another agent is working for it. */
  helper?: boolean;
  /** Where the agent's commands run. */
  system?: CommandSystem | undefined;
  size?: number;
  still?: boolean;
  /** Never paler: for a screen where the color says who. */
  full?: boolean;
  className?: string;
}) {
  const id = useId();
  const { shape, color } = useAgentLook(agentId);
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
          <g mask={`url(#${id})`} opacity={look.dim && !full ? DIM : undefined}>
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
