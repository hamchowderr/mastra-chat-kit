'use client';

import { type ReactNode, useState } from 'react';
import {
  type CommandSystem,
  logoUrl,
  type ToolIcon,
  type ToolMark,
} from '@/lib/agent-controller/tool-marks';

// The color pictures for the tools an agent uses (bead mastra-chat-kit-0z6.4), as the owner
// approved them, drawn for a white bubble of radius 48 around 0 0. A platform's tool shows
// its logo, a command the logo of the system it runs on.

const line = (d: string, stroke: string, width: number) => (
  <path
    d={d}
    fill="none"
    stroke={stroke}
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
  />
);

const LOBES = [
  [9, -18, 10],
  [18, -9, 10],
  [21, 4, 10],
  [15, 16, 10],
  [7, 20, 9],
  [9, 0, 13],
] as const;

const brainHalf = (fill: string) => (
  <>
    {LOBES.map(([x, y, r]) => (
      <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={fill} />
    ))}
    {line('M9 -19Q17 -18 15 -10M27 -3Q17 -6 13 1Q10 6 14 10M8 21Q9 14 17 17', '#B02E5C', 4)}
  </>
);

const WRENCH = (
  <g transform="rotate(40)">
    <path
      d="M-8 -3V27A8 8 0 0 0 8 27V-3A19 19 0 0 0 11 -33V-17L0 -11L-11 -17V-33A19 19 0 0 0 -8 -3Z"
      fill="#5F7391"
    />
    <path d="M-8 8V27A8 8 0 0 0 8 27V8Z" fill="#E8590C" />
  </g>
);

const PICTURES: Record<Exclude<ToolIcon, 'terminal' | 'helper'>, ReactNode> = {
  globe: (
    <>
      <circle r="30" fill="#2474E8" />
      <ellipse rx="14" ry="29" fill="none" stroke="#fff" strokeWidth="4.5" />
      {line('M-28 0H28M-23 -15H23M-23 15H23', '#fff', 4)}
    </>
  ),
  search: (
    <>
      {line('M10 10L24 24', '#4C2BA6', 12)}
      <circle cx="-6" cy="-6" r="18" fill="#CFE6FF" stroke="#7B4DEB" strokeWidth="8" />
      {line('M-15 -9A10 10 0 0 1 -7 -15', '#fff', 4)}
    </>
  ),
  file: (
    <>
      <path
        d="M-22 -24a6 6 0 0 1 6 -6H7L22 -15V24a6 6 0 0 1 -6 6H-16a6 6 0 0 1 -6 -6Z"
        fill="#3F5BE8"
      />
      <path d="M7 -30L22 -15H11a4 4 0 0 1 -4 -4Z" fill="#B4C1FF" />
      {line('M-11 -4H11M-11 7H11M-11 18H3', '#fff', 5)}
    </>
  ),
  pencil: (
    <g transform="rotate(45)">
      <path d="M-10 -27a6 6 0 0 1 6 -6H4a6 6 0 0 1 6 6V-22H-10Z" fill="#F0527A" />
      <path d="M-10 -22H10V-16H-10Z" fill="#8A94A6" />
      <path d="M-10 -16H10V13H-10Z" fill="#FFA726" />
      <path d="M-3 -16H3V13H-3Z" fill="#FFC766" />
      <path d="M-10 13H10L0 33Z" fill="#E9B987" />
      <path d="M-4.5 24H4.5L0 33Z" fill="#3A2A20" />
    </g>
  ),
  bin: (
    <>
      <path d="M-20 -11H20L16 24a6 6 0 0 1 -6 5H-10a6 6 0 0 1 -6 -5Z" fill="#E5484D" />
      {line('M-7 -1L-6 18M7 -1L6 18', '#fff', 5)}
      {line('M-25 -17H25M-8 -26H8', '#A3262B', 7)}
    </>
  ),
  cursor: (
    <>
      <path
        d="M-18 -27L26 2L7 8L-3 27Z"
        fill="#F2611D"
        stroke="#F2611D"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path d="M-18 -27L7 8L-3 27Z" fill="#C9430A" />
    </>
  ),
  brain: (
    <g transform="scale(1.04)">
      <g transform="scale(-1 1)">{brainHalf('#F27C9E')}</g>
      {brainHalf('#F79BB5')}
      {line('M0 -22V24', '#B02E5C', 4)}
    </g>
  ),
  database: (
    <>
      <path d="M-24 8V19A24 10 0 0 0 24 19V8Z" fill="#0B7A75" />
      <path d="M-24 -6V7A24 10 0 0 0 24 7V-6Z" fill="#fff" />
      <path d="M-24 -6V4A24 10 0 0 0 24 4V-6Z" fill="#0E9A93" />
      <path d="M-24 -19V-9A24 10 0 0 0 24 -9V-19Z" fill="#fff" />
      <path d="M-24 -19V-11A24 10 0 0 0 24 -11V-19Z" fill="#14B8AE" />
      <ellipse cy="-20" rx="24" ry="9" fill="#7DE3DC" />
    </>
  ),
  calendar: (
    <>
      <path d="M-27 -14H27V21a6 6 0 0 1 -6 6H-21a6 6 0 0 1 -6 -6Z" fill="#DCE3EE" />
      <path d="M-27 -8V-18a6 6 0 0 1 6 -6H21a6 6 0 0 1 6 6V-8Z" fill="#E23D3D" />
      {line('M-13 -29V-19M13 -29V-19', '#8F1F1F', 6)}
      <circle cx="-14" cy="3" r="4" fill="#6B7789" />
      <circle cx="0" cy="3" r="4" fill="#6B7789" />
      <circle cx="14" cy="3" r="4" fill="#6B7789" />
      <circle cx="-14" cy="16" r="4" fill="#6B7789" />
      <circle cx="0" cy="16" r="6" fill="#E23D3D" />
    </>
  ),
  image: (
    <>
      <rect x="-30" y="-24" width="60" height="48" rx="6" fill="#3FA9F5" />
      <circle cx="-14" cy="-9" r="7" fill="#FFD54A" />
      <path d="M-30 14L-11 -1L9 24H-24a6 6 0 0 1 -6 -6Z" fill="#1F9D55" />
      <path d="M-9 24L13 -7L30 13V18a6 6 0 0 1 -6 6Z" fill="#157A40" />
    </>
  ),
  chat: (
    <>
      <path
        d="M-21 -25H21a9 9 0 0 1 9 9V7a9 9 0 0 1 -9 9H-3L-17 29V16H-21a9 9 0 0 1 -9 -9V-16a9 9 0 0 1 9 -9Z"
        fill="#7A3FE0"
      />
      <circle cx="-14" cy="-4" r="4.5" fill="#fff" />
      <circle cx="0" cy="-4" r="4.5" fill="#fff" />
      <circle cx="14" cy="-4" r="4.5" fill="#fff" />
    </>
  ),
  checklist: (
    <>
      <circle cx="-20" cy="-19" r="8.5" fill="#1FA45B" />
      <circle cx="-20" cy="1" r="8.5" fill="#1FA45B" />
      <circle cx="-20" cy="20" r="8.5" fill="#B8C1CE" />
      {line('M-24 -19L-21 -16L-16 -23M-24 1L-21 4L-16 -3', '#fff', 3)}
      {line('M-4 -19H27M-4 1H18', '#4A5A73', 7)}
      {line('M-4 20H27', '#B8C1CE', 7)}
    </>
  ),
  weather: (
    <>
      <g transform="translate(9 -9)">
        {line(
          'M0 -18V-23M0 18V23M-18 0H-23M18 0H23M13 -13L16 -16M-13 -13L-16 -16M13 13L16 16M-13 13L-16 16',
          '#F59E0B',
          5.5,
        )}
        <circle r="13" fill="#FFB31A" />
      </g>
      <path
        d="M-17 26A13 13 0 0 1 -18 1A16 16 0 0 1 12 -1A13.5 13.5 0 0 1 14 26Z"
        fill="#5B9BE6"
        stroke="#fff"
        strokeWidth="6"
        paintOrder="stroke"
      />
    </>
  ),
  wrench: WRENCH,
};

/** Windows and Apple from Simple Icons (CC0); the penguin is drawn here. */
const SYSTEMS: Record<CommandSystem, ReactNode> = {
  windows: (
    <path
      transform="translate(-27 -27) scale(2.25)"
      fill="#0078D4"
      d="M0 0H11.377V11.372H0ZM12.623 0H24V11.372H12.623ZM0 12.623H11.377V24H0ZM12.623 12.623H24V24H12.623Z"
    />
  ),
  macos: (
    <path
      transform="translate(-30 -32) scale(2.5)"
      fill="#111111"
      d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
    />
  ),
  linux: (
    <>
      <path
        d="M0 -35C-11 -35 -14 -27 -13 -17C-13 -8 -26 3 -25 17C-24 27 -13 31 0 31S24 27 25 17C26 3 13 -8 13 -17C14 -27 11 -35 0 -35Z"
        fill="#1B1B1F"
      />
      <path
        d="M0 -10C-10 -8 -17 5 -16 15C-15 24 -8 27 0 27S15 24 16 15C17 5 10 -8 0 -10Z"
        fill="#fff"
      />
      <ellipse cx="-5" cy="-21" rx="4" ry="5.5" fill="#fff" />
      <ellipse cx="5" cy="-21" rx="4" ry="5.5" fill="#fff" />
      <circle cx="-4" cy="-20" r="2.2" fill="#1B1B1F" />
      <circle cx="4" cy="-20" r="2.2" fill="#1B1B1F" />
      <path d="M-8 -14Q0 -19 8 -14Q0 -5 -8 -14Z" fill="#F5A800" />
      <ellipse cx="-14" cy="29" rx="12" ry="6" fill="#F5A800" />
      <ellipse cx="14" cy="29" rx="12" ry="6" fill="#F5A800" />
    </>
  ),
};

/**
 * What an agent is using, in color. A logo that fails to load, an unknown tool, or a command
 * on an unknown system shows the wrench.
 */
export function ToolPicture({
  mark,
  system,
}: {
  mark: ToolMark;
  /** Where the agent's commands run, when the server says. */
  system?: CommandSystem | undefined;
}) {
  const [failed, setFailed] = useState('');
  if (mark.kind === 'logo') {
    if (failed === mark.slug) return WRENCH;
    return (
      <image
        href={logoUrl(mark.slug)}
        x="-29"
        y="-29"
        width="58"
        height="58"
        onError={() => setFailed(mark.slug)}
      />
    );
  }
  if (mark.icon === 'terminal') return system ? SYSTEMS[system] : WRENCH;
  // A helper is drawn by the avatar itself, as a small second agent.
  if (mark.icon === 'helper') return WRENCH;
  return PICTURES[mark.icon];
}
