import type { ReactNode } from 'react';
import type { MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';

// The marks and eyes of the agent avatar (bead mastra-chat-kit-0z6.3), as the owner approved
// them. Each status has its own mark and its own eyes, so it reads without its color. Drawn
// for a body of radius 100 and a bubble of radius 48, both around 0 0.

/** One eye: two curves (`M x y Q x y x y`), the same commands everywhere so they can morph. */
type Eye = { curves: readonly [string, string]; width: number };

const eye = (width: number, a: string, b = a): Eye => ({ curves: [a, b], width });

const EYES = {
  open: eye(23, 'M0 -13Q0 0 0 13'),
  wide: eye(40, 'M0 -4Q0 0 0 4'),
  happy: eye(14, 'M-20 10Q0 -26 20 10'),
  cross: eye(13, 'M-15 -15Q0 0 15 15', 'M-15 15Q0 0 15 -15'),
  dot: eye(24, 'M0 -1Q0 0 0 1'),
  flat: eye(14, 'M-17 0Q0 0 17 0'),
  closed: eye(13, 'M-20 -4Q0 20 20 -4'),
  half: eye(20, 'M-7 6Q0 6 7 6'),
} as const satisfies Record<string, Eye>;

export type StatusLook = {
  eyes: Eye;
  /** The bubble's color. Without one it takes the body's. */
  tint?: string;
  mark?: ReactNode;
  /** An agent that is not at work is dimmed. */
  dim?: boolean;
};

const line = (d: string, width: number) => (
  <path
    d={d}
    fill="none"
    stroke="currentColor"
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
  />
);

export const STATUS_LOOKS: Record<MonitorStatus, StatusLook> = {
  queued: {
    eyes: EYES.open,
    dim: true,
    mark: (
      <>
        {line('M0 0V-27', 12)}
        {line('M0 0H21', 12)}
      </>
    ),
  },
  working: { eyes: EYES.open },
  paused: {
    eyes: EYES.half,
    tint: '#D3BDFF',
    mark: (
      <>
        {line('M-12 -17V17', 15)}
        {line('M12 -17V17', 15)}
      </>
    ),
  },
  quiet: {
    eyes: EYES.dot,
    tint: '#FF9A3D',
    mark: (
      <>
        {line('M-17 -24H17M-17 24H17', 9)}
        <path
          d="M-14 -20H14L3 0L14 20H-14L-3 0Z"
          fill="currentColor"
          stroke="currentColor"
          strokeWidth={4}
          strokeLinejoin="round"
        />
      </>
    ),
  },
  'needs-you': {
    eyes: EYES.wide,
    tint: '#FFCF3A',
    mark: (
      <>
        {line('M-13 -13A14 14 0 1 1 6 -1Q0 2 0 8', 11)}
        <circle cy="25" r="7.5" fill="currentColor" />
      </>
    ),
  },
  done: { eyes: EYES.happy, tint: '#4FD584', mark: line('M-21 2L-6 17L22 -15', 14) },
  failed: {
    eyes: EYES.cross,
    tint: '#FF5A4D',
    mark: (
      <>
        {line('M0 -25V5', 14)}
        <circle cy="25" r="8.5" fill="currentColor" />
      </>
    ),
  },
  stopped: {
    eyes: EYES.flat,
    tint: '#DDE1E8',
    dim: true,
    mark: <rect x="-20" y="-20" width="40" height="40" rx="5" fill="currentColor" />,
  },
  sleeping: {
    eyes: EYES.closed,
    tint: '#8FB0FF',
    dim: true,
    mark: (
      <>
        {line('M-27 -4H-3L-27 24H-3', 10)}
        {line('M8 -27H26L8 -6H26', 9)}
      </>
    ),
  },
  'no-signal': {
    eyes: EYES.open,
    tint: '#DDE1E8',
    mark: (
      <>
        {line('M-25 -3A34 34 0 0 1 25 -3', 13)}
        <circle cy="19" r="10" fill="currentColor" />
        <path d="M-26 27L26 -25" stroke="#DDE1E8" strokeWidth={27} />
        {line('M-23 24L23 -22', 13)}
      </>
    ),
  },
};

/** The helper's eyes: the bubble becomes a small second agent. */
export const HELPER_MARK = (
  <>
    {line('M-13 -9V5', 12)}
    {line('M13 -9V5', 12)}
  </>
);

/**
 * A bubble of radius 48 around 0 0. A tinted one keeps its color in both themes, with a
 * near-black mark and, on a light page, a near-black edge: yellow or light grey alone
 * would not stand out from white. One without a tint takes the body's color.
 */
export function Bubble({ tint, children }: { tint?: string | undefined; children?: ReactNode }) {
  return (
    <>
      <circle
        r={tint ? 45.5 : 48}
        fill={tint ?? 'currentColor'}
        className={tint ? 'stroke-zinc-900 dark:stroke-transparent' : undefined}
        strokeWidth={tint ? 5 : 0}
      />
      <g className={tint ? 'text-zinc-900' : 'text-white dark:text-zinc-900'}>{children}</g>
    </>
  );
}

/** A status bubble on its own, such as beside a count. */
export function StatusMark({ status, className }: { status: MonitorStatus; className?: string }) {
  const look = STATUS_LOOKS[status];
  return (
    <svg aria-hidden="true" viewBox="-49 -49 98 98" className={className}>
      <Bubble tint={look.tint}>{look.mark}</Bubble>
    </svg>
  );
}
