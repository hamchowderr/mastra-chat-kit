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
    const agent = query.get('agent');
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
        opens: {
          ...(reader ? { [reader.id]: { count: PAGES - i, last: 1 } } : {}),
          // The one agent asked for has read them over the last weeks.
          ...(agent ? { [agent]: { count: 1, last: Date.now() - i * 12 * 3_600_000 } } : {}),
        },
      };
    });
    return route.fulfill({
      json: {
        pages,
        total: PAGES,
        links: [],
        topics: [topicOf(topic)],
        agents: readers.map(({ id, pages }) => ({ id, pages })),
        looks: { behind: 3, shared: 20, one: 30, nobody: agent ? 0 : 40 },
      },
    });
  });
  await page.route('**/api/agent-controller/knowledge/table?**', (route) =>
    route.fulfill({
      json: {
        rows: TOPICS.map((t) => ({
          topicId: t.id,
          name: t.name,
          pages: PAGES,
          by: { [`g:${t.id}`]: 120, 'g:t0': 30 },
        })),
      },
    }),
  );
  await page.goto('/knowledge');
  await expect(page.locator('[data-kind="topic"]').first()).toBeVisible();
}

for (const { width, height, agents, topics, pages } of [
  { width: 1440, height: 800, agents: 12, topics: 40, pages: 40 },
  { width: 1360, height: 780, agents: 12, topics: 40, pages: 40 },
  { width: 1280, height: 720, agents: 8, topics: 16, pages: 28 },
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
    const helpers = page.locator('[data-unit-id^="helper-"]');
    await expect(helpers).toHaveCount(8);

    // One of its agents, with its card, and its pages by when it read them.
    const clear = async () => {
      await page.mouse.move(0, 0);
      await expect.poll(() => covered(page)).toEqual([]);
    };
    await helpers.first().click();
    await expect(page.getByText(/ has read /).first()).toBeVisible();
    await clear();
    const about = page.getByRole('button', { name: /^About / });
    if (await about.isVisible()) await about.click();
    await page.getByRole('button', { name: 'See when it read them' }).click();
    await expect(page.getByText('Last 24 hours')).toBeVisible();
    await clear();
    // The time rings, the agent and the group.
    for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
    await expect(page.locator('[data-unit-id]')).toHaveCount(agents);

    // Every topic is a row, also those the map has no room for.
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(page.getByRole('table').getByRole('rowheader')).toHaveCount(TOPICS.length);
  });
}
