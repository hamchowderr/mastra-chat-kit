import { expect, type Page } from '@playwright/test';

// Made-up agents for the Agents page (bead mastra-chat-kit-m7r.19): the thread list and the two
// live feeds, in the server's shapes, so that a test can have as many agents as it wants.

type Emit = (feed: string, type: string, data: unknown) => void;
type Fed = { __emit: Emit };

const TEAMS = ['Roster', 'Returns', 'Shop', 'Rental', 'Courier', 'Care', 'Campaign', 'Stock'];
const CITIES = ['Ghent', 'Utrecht', 'Bruges', 'Antwerp', 'Leuven', 'Rotterdam', 'Groningen'];
/** Every name is another one; some take two lines. */
const nameOf = (i: number) => {
  const round = Math.floor(i / (TEAMS.length * CITIES.length));
  const name = `${TEAMS[i % TEAMS.length]} ${CITIES[Math.floor(i / TEAMS.length) % CITIES.length]}`;
  return round ? `${name} ${round + 1}` : name;
};

const recordOf = (i: number, over: object = {}) => ({
  resourceId: 'me',
  threadId: `t${i}`,
  sessionId: `me::work:t${i}`,
  status: 'success',
  since: Date.now() - (i + 1) * 60_000,
  toolCount: 0,
  lastSignalAt: Date.now(),
  ...over,
});

/** `count` agents with the chat: agents 3 and 4 wait, 5 failed, every tenth works. */
export async function openCrew(page: Page, count: number) {
  // The chat is one of them.
  const agents = Array.from({ length: count - 1 }, (_, i) => ({
    id: `crew-${i}`,
    name: nameOf(i),
  }));
  const at = new Date().toISOString();
  const thread = (id: string, title: string, agent: object) => ({
    id,
    title,
    archived: false,
    createdAt: at,
    updatedAt: at,
    parentThreadId: 'main',
    status: 'done',
    agent,
  });
  await page.route('**/api/agent-controller/threads', (route) =>
    route.fulfill({
      json: {
        threads: agents.flatMap((agent, i) => [
          thread(`t${i}`, `Plan the week of ${agent.name}`, agent),
          thread(`old${i}`, `Last week in ${agent.name}, with the holidays`, agent),
        ]),
      },
    }),
  );
  const sent: { url: string; body: unknown }[] = [];
  await page.route('**/api/mastra/**', (route) => {
    const url = route.request().url();
    if (url.includes('/modes')) return route.fulfill({ json: { modes: [] } });
    if (route.request().method() === 'POST') {
      sent.push({ url, body: route.request().postDataJSON() });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.addInitScript(() => {
    const feeds: (EventTarget & { url: string })[] = [];
    class TestEventSource extends EventTarget {
      onerror = null;
      constructor(public url: string) {
        super();
        feeds.push(this);
      }
      close() {}
    }
    Object.assign(window, {
      EventSource: TestEventSource,
      __emit: ((feed, type, data) => {
        for (const f of feeds) {
          if (f.url.includes(feed)) {
            f.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
          }
        }
      }) as Emit,
      __feeds: feeds,
    });
  });
  const listed = page.waitForResponse('**/api/agent-controller/threads');
  await page.goto('/monitor');
  await listed;
  await page.waitForFunction(
    () => (window as unknown as { __feeds: { url: string }[] }).__feeds.length >= 2,
  );
  const waits = {
    status: 'suspended',
    waitingOn: 'approval',
    tool: 'mastra_workspace_execute_command',
  };
  await emit(page, 'monitor', 'snapshot', {
    heartbeatMs: 600_000,
    records: agents.map((_, i) =>
      recordOf(
        i,
        i === 3 || i === 4
          ? { ...waits, toolCallId: `call-${i}`, ask: 'pnpm run roster --week 14 --city all' }
          : i === 2
            ? { status: 'failed', reason: 'The roster file is locked by someone else.' }
            : i % 10 === 0
              ? { status: 'running', tool: 'firecrawl_search' }
              : {},
      ),
    ),
  });
  await emit(page, 'knowledge', 'snapshot', {
    heartbeatMs: 600_000,
    totals: { pages: 0, test: 0, topics: [], agents: [] },
    pages: [],
    links: [],
  });
  await expect(page.getByRole('list', { name: 'Agents' }).getByRole('listitem')).toHaveCount(count);
  return {
    sent,
    names: agents.map((a) => a.name),
    /** A new status of agent `i`. */
    status: (i: number, over: object) => emit(page, 'monitor', 'status', recordOf(i, over)),
  };
}

const emit = (page: Page, ...args: Parameters<Emit>) =>
  page.evaluate((a) => (window as unknown as Fed).__emit(...a), args);

export const story = (page: Page) => page.getByRole('region', { name: /, story$/ });

/** The page fills the screen and never scrolls, and nothing of the story is cut off or covered. */
export async function expectOneScreen(page: Page) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of [document.documentElement, document.querySelector('#panel')]) {
      if (!el) continue;
      if (el.scrollHeight > el.clientHeight + 1) out.push(`${el.id || 'page'} scrolls down`);
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.id || 'page'} scrolls sideways`);
    }
    const story = document.querySelector('[data-story]');
    const box = story?.getBoundingClientRect();
    if (!story || !box) return ['no story'];
    for (const el of story.querySelectorAll('h2, p, nav button, button, a, [data-sheet]')) {
      // What is on the sheet scrolls inside it.
      if (el.closest('[data-sheet]') && !el.matches('[data-sheet]')) continue;
      // Left out on a narrow screen.
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      const what = el.textContent || el.getAttribute('aria-label');
      const inside =
        r.left >= box.left - 1 &&
        r.right <= box.right + 1 &&
        r.top >= box.top - 1 &&
        r.bottom <= Math.min(box.bottom, innerHeight) + 1;
      if (!inside) out.push(`outside: ${what}`);
      if (el.matches('[data-sheet]') && r.height < 60) out.push('the sheet has no room');
      if (el.matches('button, a')) {
        const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        if (!top || !(el.contains(top) || top.contains(el))) out.push(`covered: ${what}`);
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>('[data-agent-id] > span')) {
      // A turning ring is a square to the browser.
      if (el.querySelector('svg')) continue;
      if (el.scrollWidth > el.clientWidth) out.push(`cut off: ${el.textContent}`);
    }
    return out;
  });
  expect(bad).toEqual([]);
}
