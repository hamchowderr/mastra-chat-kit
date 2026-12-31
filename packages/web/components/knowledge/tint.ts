// An agent's color as the variable `--tint`, for surfaces and slices (bead
// mastra-chat-kit-m7r.13). Words stay in the page's own text colors. The values are
// BODY_COLORS' (tests/agent-controller/agent-looks.test.tsx compares them).

import type { Color } from '@/components/monitor/agent-face';

const TINTS: Record<Color, string> = {
  violet: '[--tint:#7B4AFA] dark:[--tint:#A65DFE]',
  sky: '[--tint:#1F6FB3] dark:[--tint:#36DEDE]',
  blue: '[--tint:#1505EB] dark:[--tint:#3B93D5]',
  amber: '[--tint:#975C17] dark:[--tint:#FEDE23]',
  green: '[--tint:#077952] dark:[--tint:#2ACD1B]',
  magenta: '[--tint:#D415CD] dark:[--tint:#FB2EC8]',
  red: '[--tint:#E61346] dark:[--tint:#FF3B30]',
  navy: '[--tint:#0C336A] dark:[--tint:#DCEEFF]',
  olive: '[--tint:#3F3D01] dark:[--tint:#678E45]',
  wine: '[--tint:#6B0541] dark:[--tint:#FAA77A]',
  mauve: '[--tint:#944F89] dark:[--tint:#B77094]',
  grape: '[--tint:#6302A8] dark:[--tint:#D49CFC]',
};
/** Reads by an agent that has no color here, and a page nobody read. */
const NONE = '[--tint:#7a808b] dark:[--tint:#a3a8b3]';

export const tintClass = (color: Color | undefined): string => (color ? TINTS[color] : NONE);
