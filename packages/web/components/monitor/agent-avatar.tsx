'use client';

import { BloubBot } from '@meowsora/bloub-react';
import {
  CheckIcon,
  CircleSlashIcon,
  ClockIcon,
  HandIcon,
  type LucideIcon,
  MoonIcon,
  PauseIcon,
  WifiOffIcon,
  XIcon,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { type MonitorStatus, STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

/** One solid bubble per status, with a mark cut through it (white on the color). */
export const BUBBLE: Partial<Record<MonitorStatus, { icon: LucideIcon; className: string }>> = {
  queued: { icon: ClockIcon, className: 'bg-slate-600' },
  paused: { icon: PauseIcon, className: 'bg-slate-700' },
  quiet: { icon: ClockIcon, className: 'bg-amber-700' },
  'needs-you': { icon: HandIcon, className: 'bg-blue-700' },
  done: { icon: CheckIcon, className: 'bg-green-700' },
  failed: { icon: XIcon, className: 'bg-red-700' },
  stopped: { icon: CircleSlashIcon, className: 'bg-zinc-700' },
  sleeping: { icon: MoonIcon, className: 'bg-indigo-700' },
  'no-signal': { icon: WifiOffIcon, className: 'bg-zinc-600' },
};

type Look = {
  shape: NonNullable<ComponentProps<typeof BloubBot>['shape']>;
  color: NonNullable<ComponentProps<typeof BloubBot>['color']>;
};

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

/** Fallback body colors (no WebGL), matching the bloub palette names roughly. */
const FALLBACK_BG: Record<string, string> = {
  purple: 'bg-purple-600',
  turquoise: 'bg-teal-500',
  blue: 'bg-blue-600',
  amber: 'bg-amber-500',
  green: 'bg-green-600',
  pink: 'bg-pink-500',
  red: 'bg-red-600',
  brown: 'bg-amber-800',
  orange: 'bg-orange-500',
};

/** The bloub behavior that matches each status (its states: idle, listen, think, work, sleep). */
const BLOUB_STATE = {
  queued: 'idle',
  working: 'work',
  paused: 'idle',
  quiet: 'think',
  'needs-you': 'listen',
  done: 'idle',
  failed: 'idle',
  stopped: 'idle',
  sleeping: 'sleep',
  'no-signal': 'idle',
} as const satisfies Record<MonitorStatus, string>;

/**
 * An agent's status at a glance (bead mastra-chat-kit-0z6.3): the bloub avatar
 * (@meowsora/bloub-react, MIT) moving the way the status suggests, a line running around it
 * while it works, and a status bubble at the lower right. Without WebGL 2 it falls back to a
 * plain round body with the kit's eyes.
 * Every status has a text label for screen readers. `still` (the page's Pause Motion
 * button) and the system's reduced-motion setting stop all movement.
 */
export function AgentAvatar({
  status,
  agentId = 'chat',
  size = 40,
  still = false,
  className,
}: {
  status: MonitorStatus;
  /** Picks the agent's own shape and color (AGENT_LOOKS). */
  agentId?: string;
  size?: number;
  still?: boolean;
  className?: string;
}) {
  const bubble = BUBBLE[status];
  const look = agentLook(agentId);
  const working = status === 'working';
  const dim = status === 'sleeping' || status === 'stopped' || status === 'no-signal';
  const { resolvedTheme } = useTheme();
  const [webgl, setWebgl] = useState(true);
  const swayRef = useRef<HTMLSpanElement>(null);
  const sway = status === 'needs-you' && !still;
  // Waiting on you: the whole avatar sways gently, about once a second (the calmer motion
  // the owner chose on 0z6.3). Web Animations keep it inside this file, so a registry
  // install needs no keyframes in the host's CSS.
  useEffect(() => {
    const el = swayRef.current;
    if (!sway || !el?.animate) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const anim = el.animate(
      [
        { transform: 'rotate(-4deg)' },
        { transform: 'rotate(4deg)' },
        { transform: 'rotate(-4deg)' },
      ],
      { duration: 1100, iterations: Number.POSITIVE_INFINITY, easing: 'ease-in-out' },
    );
    return () => anim.cancel();
  }, [sway]);
  return (
    <span
      ref={swayRef}
      role="img"
      aria-label={STATUS_LABEL[status]}
      className={cn('relative inline-flex shrink-0', className)}
      style={{ width: size, height: size }}
    >
      {webgl ? (
        <BloubBot
          shape={look.shape}
          color={look.color}
          size={size}
          state={BLOUB_STATE[status]}
          theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
          paused={still || status === 'no-signal' || status === 'paused'}
          className={cn('size-full', dim && 'opacity-70')}
          onRenderStatus={(next) => {
            if (next === 'unavailable' || next === 'error') setWebgl(false);
          }}
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            'flex size-full items-center justify-center gap-[14%] rounded-full',
            FALLBACK_BG[String(look.color)] ?? 'bg-zinc-900',
            dim && 'opacity-70',
          )}
        >
          {/* The kit's eyes: two rounded bars, closed to slits while asleep. */}
          <span
            className={cn(
              'w-[14%] rounded-full bg-white',
              status === 'sleeping' ? 'h-[6%]' : 'h-[28%]',
            )}
          />
          <span
            className={cn(
              'w-[14%] rounded-full bg-white',
              status === 'sleeping' ? 'h-[6%]' : 'h-[28%]',
            )}
          />
        </span>
      )}
      {working && (
        <span
          aria-hidden
          className={cn(
            'absolute -inset-[3px] rounded-full border-2 border-transparent border-t-blue-600 dark:border-t-blue-400',
            // About 8 seconds a turn: calm enough that busy agents don't draw the eye.
            !still && 'motion-safe:animate-[spin_8s_linear_infinite]',
          )}
        />
      )}
      {bubble && (
        <span
          aria-hidden
          className={cn(
            'absolute -right-0.5 -bottom-0.5 flex size-[45%] min-h-3.5 min-w-3.5 items-center justify-center rounded-full text-white ring-2 ring-background',
            bubble.className,
          )}
        >
          <bubble.icon className="size-[70%]" strokeWidth={3} />
        </span>
      )}
    </span>
  );
}
