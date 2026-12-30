import { describe, expect, it } from 'vitest';
import {
  circleOf,
  NO_TOPIC,
  openPage,
  pointAt,
  RINGS,
  ringOf,
  SLICE_FROM,
  shareText,
} from '@/lib/agent-controller/knowledge-circle';
import type { MonitorCard } from '@/lib/agent-controller/use-agent-monitor';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

// Where the Circle puts pages (bead mastra-chat-kit-m7r.4).

const NOW = new Date(2026, 5, 20, 15, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const page = (id: string, over: Partial<MapPage> = {}): MapPage => ({
  id,
  name: id,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'agent:chat',
  notes: 0,
  opens: {},
  ...over,
});
const opened = (ago: number, count = 1) => ({ last: NOW - ago, count });
const card = (over: Partial<MonitorCard>): MonitorCard => ({
  threadId: 't',
  title: 't',
  agentName: 'Chat',
  agentId: 'chat',
  work: false,
  status: 'working',
  since: NOW,
  ...over,
});

const PAGES = [
  page('guides', { topicId: 'guides', opens: { chat: opened(3 * DAY, 2) } }),
  page('memory', {
    topicId: 'guides',
    opens: { chat: opened(HOUR, 6), research: opened(9 * DAY) },
  }),
  page('market', { topicId: 'market', opens: { research: opened(HOUR, 3) } }),
  page('prices', { topicId: 'market' }),
  page('loose', { opens: { chat: opened(40 * DAY, 2) } }),
];

describe('the Circle', () => {
  it('picks the ring by calendar day, and the outer one for a page never opened', () => {
    expect(ringOf(NOW, NOW)).toBe(0);
    expect(ringOf(NOW - 14 * HOUR, NOW)).toBe(0);
    // Yesterday evening is less than a day ago, but not today.
    expect(ringOf(NOW - 16 * HOUR, NOW)).toBe(1);
    expect(ringOf(NOW - 6 * DAY, NOW)).toBe(1);
    expect(ringOf(NOW - 7 * DAY, NOW)).toBe(2);
    expect(ringOf(NOW - 13 * DAY, NOW)).toBe(2);
    expect(ringOf(NOW - 14 * DAY, NOW)).toBe(3);
    expect(ringOf(undefined, NOW)).toBe(3);
  });

  it("draws every page inside its ring and its topic's slice", () => {
    for (const agent of ['chat', 'research', 'writer']) {
      const { topics, marks } = circleOf(PAGES, agent, NOW);
      expect(marks).toHaveLength(PAGES.length);
      for (const mark of marks) {
        expect(mark.ring).toBe(ringOf(mark.page.opens[agent]?.last, NOW));
        const distance = Math.hypot(mark.x, mark.y);
        expect(distance).toBeLessThan(RINGS[mark.ring]?.edge ?? 0);
        expect(distance).toBeGreaterThan(RINGS[mark.ring - 1]?.edge ?? SLICE_FROM);
        const slice = topics.find((t) => t.id === mark.page.topicId);
        expect(mark.angle).toBeGreaterThan(slice?.from ?? 360);
        expect(mark.angle).toBeLessThan(slice?.to ?? 0);
        const [x, y] = pointAt(mark.angle, distance);
        expect([mark.x, mark.y]).toEqual([expect.closeTo(x), expect.closeTo(y)]);
      }
    }
  });

  it("gives each topic its share of the agent's opens, pages without one last", () => {
    const shares = (agent: string) =>
      circleOf(PAGES, agent, NOW).topics.map((t) => [t.name, shareText(t)]);
    expect(shares('chat')).toEqual([
      ['guides', '80% of reads'],
      ['market', 'never read'],
      [NO_TOPIC, '20% of reads'],
    ]);
    expect(shares('research')).toEqual([
      ['guides', '25% of reads'],
      ['market', '75% of reads'],
      [NO_TOPIC, 'never read'],
    ]);
    expect(shareText({ share: 0.004, opens: 1 })).toBe('<1% of reads');
  });

  it('draws a page opened more often bigger, and keeps every angle for another agent', () => {
    const chat = circleOf(PAGES, 'chat', NOW).marks;
    const size = (id: string) => chat.find((m) => m.page.id === id)?.r ?? 0;
    expect(size('memory')).toBeGreaterThan(size('guides'));
    expect(size('guides')).toBeGreaterThan(size('prices'));
    expect(circleOf(PAGES, 'research', NOW).marks.map((m) => m.angle)).toEqual(
      chat.map((m) => m.angle),
    );
  });

  it('moves marks that would overlap apart instead of shrinking them, and keeps their ring', () => {
    const many = Array.from({ length: 24 }, (_, i) =>
      page(`p${i}`, { topicId: `p${i % 4}`, opens: { chat: opened(HOUR, 9) } }),
    );
    const { marks } = circleOf(many, 'chat', NOW);
    // The largest a mark gets: every page here is read as often.
    expect(marks[0]?.r).toBeGreaterThan(18);
    marks.forEach((a, i) => {
      const far = Math.hypot(a.x, a.y);
      expect(far - a.r).toBeGreaterThan(SLICE_FROM);
      expect(far + a.r).toBeLessThan(RINGS[0].edge);
      for (const b of marks.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
    });
  });

  it('shrinks the marks of a full map until none overlap', () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      page(`p${i}`, { topicId: `p${i % 8}`, opens: { chat: opened(HOUR, i + 1) } }),
    );
    const { marks } = circleOf(many, 'chat', NOW);
    marks.forEach((a, i) => {
      for (const b of marks.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
    });
  });

  it('has nothing to draw without pages', () => {
    expect(circleOf([], 'chat', NOW)).toEqual({ topics: [], marks: [], talks: [] });
  });

  it('gives conversations places of their own, the same for every agent', () => {
    const pages = [1, 2, 3].map((i) => ({
      id: `p${i}`,
      name: `p${i}`,
      createdAt: 1,
      updatedAt: 1,
      updatedBy: 'agent:chat',
      notes: 0,
      opens: {},
    }));
    const talks = [...Array(30)].map((_, i) => ({
      id: `t${i}`,
      title: `t${i}`,
      pages: [{ pageId: `p${(i % 3) + 1}`, agentId: 'chat', opened: NOW }],
    }));
    const around = (agentId: string) => circleOf(pages, agentId, NOW, pages, talks);
    const direction = ({ x, y }: { x: number; y: number }) => Math.atan2(y, x).toFixed(6);
    const chat = around('chat');
    const code = around('code');
    expect(chat.talks).toHaveLength(30);
    expect(chat.talks.every((t) => t.ring === 0)).toBe(true);
    expect(code.talks.every((t) => t.ring === 3)).toBe(true);
    expect(code.talks.map(direction)).toEqual(chat.talks.map(direction));
    const placed = [...chat.marks, ...chat.talks];
    placed.forEach((a, i) => {
      for (const b of placed.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
      }
    });
  });
});

describe('the page an agent has open', () => {
  const run = card({ startedAt: NOW - 2 * HOUR });

  it('is the one it opened last in a run that has not ended', () => {
    expect(openPage(PAGES, [run], 'chat')?.id).toBe('memory');
    expect(openPage(PAGES, [{ ...run, status: 'needs-you' }], 'chat')?.id).toBe('memory');
    expect(openPage(PAGES, [{ ...run, status: 'done' }], 'chat')).toBeUndefined();
    expect(openPage(PAGES, [], 'chat')).toBeUndefined();
  });

  it('is never one from an earlier run, nor a made-up open', () => {
    expect(openPage(PAGES, [card({ startedAt: NOW })], 'chat')).toBeUndefined();
    const test = PAGES.map((p) => ({ ...p, test: true as const }));
    expect(openPage(test, [run], 'chat')).toBeUndefined();
  });

  it('works for a helper while the agent it helps runs', () => {
    expect(openPage(PAGES, [{ ...run, helper: 'research' }], 'research')?.id).toBe('market');
    expect(openPage(PAGES, [run], 'research')).toBeUndefined();
  });
});
