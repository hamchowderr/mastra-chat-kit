import { expect, type Page, test } from '@playwright/test';
import { covered } from './covered';

/**
 * The knowledge map with more than it has room for (bead mastra-chat-kit-m7r.14): 200 agents and
 * 10,000 pages in 50 topics. Made up here, in the shape the server counts them (its
 * lib/map-totals.ts and lib/knowledge-map.ts).
 */

const TOPICS = Array.from({ length: 50 }, (_, t) => ({ id: `t${t}`, name: `Area ${t + 1}` }));
const PAGES = 200;
const AGENTS = Array.from({ length: 200 }, (_, i) => ({
  id: `helper-${i + 1}`,
  topicId: `t${i % 25}`,
  pages: 40,
  count: 400 - i,
  last: 1,
}));
const agentsOf = (topicId: string) => AGENTS.filter((a) => a.topicId === topicId);
const topicOf = ({ id, name }: (typeof TOPICS)[number]) => {
  const readers = agentsOf(id);
  const count = readers.reduce((sum, a) => sum + a.count, 0);
  return {
    id,
    name,
    createdAt: 1,
    pages: PAGES,
    reads: count + 100,
    readers: Object.fromEntries(readers.map((a) => [a.id, { count: a.count, last: 1 }])),
    groups: { ...(readers.length ? { [id]: count } : {}), t0: 100 },
  };
};
const TOTALS = {
  pages: TOPICS.length * PAGES,
  test: 0,
  topics: TOPICS.map(topicOf),
  agents: AGENTS,
};

async function openLargeMap(page: Page) {
  await page.route('**/api/agent-controller/knowledge/feed', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `event: snapshot\ndata: ${JSON.stringify({ totals: TOTALS, heartbeatMs: 60_000 })}\n\n`,
    }),
  );
  await page.route('**/api/agent-controller/knowledge/pages?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const topic = TOPICS.find((t) => t.id === query.get('topic')) ?? { id: 't0', name: 'Area 1' };
    const readers = agentsOf(topic.id);
    const pages = Array.from({ length: PAGES }, (_, i) => {
      const reader = readers[i % 9];
      return {
        id: `${topic.id}-${i}`,
        name: `${topic.name} page ${i + 1}`,
        topicId: topic.id,
        createdAt: 1,
        updatedAt: 1,
        updatedBy: 'agent:helper-1',
        notes: 0,
        opens: reader ? { [reader.id]: { count: PAGES - i, last: 1 } } : {},
      };
    });
    return route.fulfill({
      json: {
        pages,
        total: PAGES,
        links: [],
        topics: [topicOf(topic)],
        agents: readers.map(({ id, pages }) => ({ id, pages })),
      },
    });
  });
  await page.goto('/knowledge');
  await expect(page.locator('[data-kind="topic"]').first()).toBeVisible();
}

for (const { width, height, agents, topics, pages } of [
  { width: 1440, height: 800, agents: 12, topics: 40, pages: 40 },
  { width: 1280, height: 720, agents: 12, topics: 40, pages: 40 },
  { width: 1024, height: 768, agents: 8, topics: 16, pages: 28 },
]) {
  test(`a map with 200 agents and 10,000 pages stays readable at ${width} by ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openLargeMap(page);
    await expect(page.locator('[data-mark-id]')).toHaveCount(topics);
    await expect(page.locator('[data-unit-id]')).toHaveCount(agents);
    await expect.poll(() => covered(page)).toEqual([]);

    // Into a topic and a group with the keyboard, and back out of each.
    const topic = page.getByRole('button', { name: /^Area 1\. 200 pages/ });
    await topic.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-kind="page"]')).toHaveCount(pages - 1);
    await page.mouse.move(0, 0);
    await expect.poll(() => covered(page)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(topic).toBeFocused();

    const group = page.getByRole('button', { name: /^Area 2 agents on the map/ });
    await group.click();
    await expect(page.locator('[data-unit-id^="helper-"]')).toHaveCount(8);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-unit-id]')).toHaveCount(agents);
  });
}
