import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { BODY_COLORS, DIM } from '@/components/monitor/agent-face';
import { STATUS_LOOKS } from '@/components/monitor/status-marks';
import { type MonitorStatus, STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';

// The agent avatar (beads mastra-chat-kit-0z6.3 and 0z6.4): its status is clear without
// color, its tool picture is in the bubble, and it stays visible in both themes.

const STATUSES = Object.keys(STATUS_LABEL) as MonitorStatus[];
const bubble = (el: HTMLElement) => el.querySelector('.aa-grow')?.innerHTML ?? '';

const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const over = (hex: string, page: string, alpha: number) =>
  rgb(hex).map((v, i) => v * alpha + (rgb(page)[i] ?? 0) * (1 - alpha));
function luminance(color: number[]) {
  const [r = 0, g = 0, b = 0] = color.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: number[], b: number[]) {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAGE = { light: '#FFFFFF', dark: '#18181B' };
/** `--foreground` in app/globals.css. */
const FILL = { light: '#18181B', dark: '#FAFAFA' };
const MARK = '#18181B';

describe('agent avatar', () => {
  it('labels every status for screen readers and gives each its own mark', () => {
    const marks = STATUSES.map((status) => {
      const { container, getByRole } = render(<AgentAvatar status={status} />);
      expect(getByRole('img', { name: STATUS_LABEL[status] })).toBeInTheDocument();
      // Colors out, so only the drawing counts.
      return bubble(container).replace(/#[0-9a-f]{6}/gi, '');
    });
    expect(new Set(marks).size).toBe(STATUSES.length);
  });

  it('gives each status its own eyes, but for queued and no signal, which differ in the body', () => {
    const eyes = (status: MonitorStatus) => STATUS_LOOKS[status].eyes;
    const plain = STATUSES.filter((s) => eyes(s) === eyes('working'));
    expect(plain.sort()).toEqual(['no-signal', 'queued', 'working']);
    const others = STATUSES.filter((s) => !plain.includes(s)).map(eyes);
    expect(new Set(others).size).toBe(others.length);
  });

  it('keeps bodies at 3:1 with the page, dimmed too, and marks at 3:1 with their bubble', () => {
    for (const color of Object.values(BODY_COLORS)) {
      for (const theme of ['light', 'dark'] as const) {
        const dimmed = over(color[theme], PAGE[theme], DIM);
        expect(contrast(dimmed, rgb(PAGE[theme])), `${color[theme]} ${theme}`).toBeGreaterThan(3);
        expect(color.className).toContain(color[theme]);
        // The mark in a bubble of the body's color: white in light, near-black in dark.
        const mark = theme === 'light' ? '#FFFFFF' : MARK;
        expect(contrast(rgb(color[theme]), rgb(mark))).toBeGreaterThan(3);
        // On the inverted fill (a picked Talk to button) a face takes the other theme's color.
        const other = theme === 'light' ? 'dark' : 'light';
        expect(contrast(rgb(color[other]), rgb(FILL[theme])), color[other]).toBeGreaterThan(3);
      }
      expect(color.inverse).toBe(`text-[${color.dark}] dark:text-[${color.light}]`);
    }
    for (const { tint } of Object.values(STATUS_LOOKS)) {
      if (!tint) continue;
      expect(contrast(rgb(tint), rgb(MARK)), tint).toBeGreaterThan(3);
      expect(contrast(rgb(tint), rgb(PAGE.dark)), tint).toBeGreaterThan(3);
    }
  });

  it('shows the tool in the bubble only while it works', () => {
    const show = (status: MonitorStatus) =>
      bubble(render(<AgentAvatar status={status} tool="knowledge_search" />).container);
    const plain = (status: MonitorStatus) =>
      bubble(render(<AgentAvatar status={status} />).container);
    expect(show('working')).toContain('#F79BB5');
    expect(show('quiet')).toBe(plain('quiet'));
    expect(show('needs-you')).toBe(plain('needs-you'));
  });

  it('draws a helper as a small second agent, not as a tool', () => {
    const helper = bubble(render(<AgentAvatar status="working" helper />).container);
    const starting = bubble(render(<AgentAvatar status="working" tool="subagent" />).container);
    expect(helper).not.toBe('');
    expect(starting).toBe(helper);
  });

  it('shows the system of a command, and the wrench when it is unknown', () => {
    const command = (system?: 'windows' | 'macos' | 'linux') =>
      bubble(
        render(
          <AgentAvatar status="working" tool="mastra_workspace_execute_command" system={system} />,
        ).container,
      );
    const wrench = bubble(render(<AgentAvatar status="working" tool="no_such" />).container);
    expect(command()).toBe(wrench);
    expect(new Set([command('windows'), command('macos'), command('linux'), wrench]).size).toBe(4);
  });

  it('falls back to the wrench when a platform logo fails to load', () => {
    const { container } = render(<AgentAvatar status="working" tool="github_create_issue" />);
    const logo = container.querySelector('image');
    expect(logo?.getAttribute('href')).toBe('https://logos.composio.dev/api/github');
    fireEvent.error(logo as Element);
    const wrench = render(<AgentAvatar status="working" tool="no_such" />).container;
    expect(bubble(container)).toBe(bubble(wrench));
  });

  it('marks nothing as moving when motion is paused', () => {
    const { container } = render(<AgentAvatar status="working" still />);
    expect(container.querySelector('[data-moving]')).toBeNull();
  });
});
