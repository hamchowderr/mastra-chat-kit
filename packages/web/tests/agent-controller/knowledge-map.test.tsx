import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linkPath } from '@/components/knowledge/knowledge-circle';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import type { AgentStatusRecord } from '@/lib/agent-controller/use-agent-monitor';
import type { MapConversation, MapLink, MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { fakeController } from './fake-controller';
import { startOf, totalsOf } from './map-start';

// The knowledge map's page (bead mastra-chat-kit-m7r.4), fed by the map's and the monitor's
// live feeds.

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

class FakeEventSource {
  static all: FakeEventSource[] = [];
  listeners = new Map<string, (e: MessageEvent) => void>();
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, fn);
  }
  close() {}
}
const emit = (feed: 'knowledge' | 'monitor', type: string, data: unknown) =>
  act(() => {
    const source = FakeEventSource.all.findLast((s) => s.url.includes(feed));
    source?.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent);
  });
const status = (over: Partial<AgentStatusRecord>): AgentStatusRecord => ({
  resourceId: 'me',
  sessionId: 'me',
  threadId: 't',
  status: 'running',
  since: Date.now(),
  startedAt: Date.now() - 1000,
  toolCount: 0,
  lastSignalAt: Date.now(),
  ...over,
});

const openMap = (
  pages: MapPage[],
  links: MapLink[] = [],
  conversations: MapConversation[] = [],
) => {
  render(<KnowledgeMap />);
  emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
  emit('knowledge', 'snapshot', {
    ...startOf(pages, links, conversations),
    heartbeatMs: 60_000,
  });
};
const mark = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}\\.`) });
/** Picks an option behind the Filter button, and closes it again. */
const filter = (option: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
  fireEvent.click(screen.getByLabelText(option));
  fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filter' }), { key: 'Escape' });
};
const line = () => screen.queryByTestId('open-line');
const slice = (id: string) => document.querySelector(`[data-slice="${id}"]`);

const now = Date.now();
const PAGES = [
  page('guides', { topicId: 'guides', opens: { chat: { last: now, count: 3 } } }),
  page('market', {
    topicId: 'market',
    updatedBy: 'user:me',
    opens: { research: { last: now, count: 1 } },
  }),
  page('loose', { opens: { chat: { last: 1, count: 1 } } }),
];

beforeEach(() => {
  FakeEventSource.all = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  fakeController({});
});
afterEach(() => vi.unstubAllGlobals());

describe('KnowledgeMap', () => {
  it('opens on the chat, and picking another agent redraws rings and shares', () => {
    openMap(PAGES);
    expect(mark('guides').dataset.ring).toBe('Today');
    expect(mark('market').dataset.ring).toBe('Longer ago');
    expect(mark('loose').dataset.ring).toBe('Longer ago');
    expect(screen.getByText('75% of reads')).toBeInTheDocument();
    expect(screen.getByText(/^These are the pages/)).toHaveTextContent(
      'These are the pages your agents keep. Chat reads guides the most and has never needed market.',
    );
    expect(screen.getByText('No topic yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Research$/ }));
    expect(mark('guides').dataset.ring).toBe('Longer ago');
    expect(mark('market').dataset.ring).toBe('Today');
    expect(screen.getByText('100% of reads')).toBeInTheDocument();
  });

  it('says which topic the agent never read, and draws its slice paler', () => {
    openMap(PAGES);
    expect(slice('market')).toHaveAttribute('data-never-read');
    expect(slice('market')).toHaveTextContent('marketnever read');
    expect(slice('guides')).not.toHaveAttribute('data-never-read');
    const strength = (id: string) =>
      Number(slice(id)?.querySelector('path')?.getAttribute('fill-opacity'));
    expect(strength('market')).toBeLessThan(strength('guides'));
  });

  it('gives a topic one color in every view, whoever is in the middle', () => {
    openMap(PAGES);
    const color = (el: Element | null | undefined) =>
      el?.outerHTML.match(/\[--topic:(#\w+)\]/)?.[1];
    const guides = color(slice('guides'));
    expect(guides).toBeDefined();
    expect(color(slice('market'))).not.toBe(guides);
    expect(color(mark('guides'))).toBe(guides);
    fireEvent.click(screen.getByRole('button', { name: /Research$/ }));
    expect(color(mark('guides'))).toBe(guides);
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    expect(color(screen.getByRole('region', { name: 'guides' }))).toBe(guides);
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    fireEvent.click(screen.getAllByRole('button', { name: /^guides\./ })[0] as Element);
    expect(color(mark('guides'))).toBe(guides);
  });

  it("draws the pages' names, and lines to the pages linked with the selected one", () => {
    openMap(PAGES, [{ from: 'guides', to: 'loose', kind: 'body' }]);
    const names = () =>
      [...document.querySelectorAll('[data-name-of]')].map((el) => el.textContent).sort();
    expect(names()).toEqual(['guides', 'loose', 'market']);
    expect(document.querySelector('[data-link]')).toBeNull();
    fireEvent.click(mark('guides'));
    expect(document.querySelector('[data-link]')).toHaveAttribute('data-link', 'guides loose');
  });

  it('draws the dotted line to the open page until another is opened or the run ends', () => {
    openMap([page('a', { topicId: 'a' }), page('b', { topicId: 'a' })]);
    emit('monitor', 'status', status({}));
    expect(line()).toBeNull();
    const open = (id: string, last: number) =>
      emit('knowledge', 'update', {
        pages: [page(id, { topicId: 'a', opens: { chat: { last, count: 1 } } })],
        removed: [],
      });
    open('a', Date.now());
    expect(line()).toHaveAttribute('data-page', 'a');
    expect(screen.getByText(/^These are the pages/)).toHaveTextContent('Chat has a open now.');
    open('b', Date.now() + 1);
    expect(line()).toHaveAttribute('data-page', 'b');
    emit('monitor', 'status', status({ status: 'success' }));
    expect(line()).toBeNull();
  });

  it('says when test data is shown, and only then', () => {
    openMap([page('a'), page('b', { test: true })]);
    expect(screen.getByText(/Showing test data: 1 of these 2 pages/)).toBeInTheDocument();
    emit('knowledge', 'update', {
      pages: [],
      removed: ['b'],
      totals: { ...totalsOf([page('a')]), gone: { topics: [], agents: [] } },
    });
    expect(screen.queryByText(/test data/)).toBeNull();
  });

  it('says that agents fill it when there are no pages', () => {
    openMap([]);
    expect(screen.getByText(/No pages yet\. Agents fill this map as they work/)).toBeVisible();
  });

  it('is usable by keyboard: one Tab stop, arrows between pages, Enter opens, Escape closes', () => {
    openMap(PAGES);
    const drawing = screen.getByRole('group', { name: 'Pages around Chat' });
    const marks = within(drawing).getAllByRole('button');
    expect(marks.filter((m) => m.tabIndex === 0)).toHaveLength(1);
    act(() => marks[0]?.focus());
    fireEvent.keyDown(marks[0] as Element, { key: 'ArrowRight' });
    expect(marks[1]).toHaveFocus();
    expect(screen.getByTestId('page-card')).toHaveTextContent(
      /marketmarketChat has never read itWritten by a person/,
    );
    fireEvent.keyDown(marks[1] as Element, { key: 'Enter' });
    expect(screen.getByRole('complementary', { name: 'Page: market' })).toBeInTheDocument();
    fireEvent.keyDown(marks[1] as Element, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

/** The page details the server answers with, by page id. */
const DETAILS: Record<string, unknown> = {
  guides: {
    page: { ...PAGES[0], version: 2, body: '# guides\n\nRead [[org:x#market|the market]].' },
    notes: [{ id: 'n1', text: 'Checked twice', by: 'agent:writer', at: now }],
    mentions: [{ id: 'n2', text: 'See guides', by: 'user:me', at: now, pageId: 'loose' }],
    linksTo: ['market'],
    linkedFrom: [],
    linkedFromTotal: 0,
    related: [],
    changes: [
      { id: 'c2', action: 'page-updated', by: 'user:me', at: now },
      {
        id: 'c1',
        action: 'page-created',
        by: 'agent:writer',
        at: now,
        thread: { id: 't/1', title: 'Write the guides' },
      },
    ],
    opens: [],
    can: { note: false, edit: false, delete: false },
  },
};

describe('page details', () => {
  const panel = () => screen.getByRole('complementary');
  beforeEach(() => {
    const others = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const id = String(url).match(/knowledge\/pages\/(.+)$/)?.[1];
      if (!id) return others(url, init);
      return Promise.resolve(
        DETAILS[id] ? Response.json(DETAILS[id]) : new Response('', { status: 404 }),
      );
    });
  });

  it('opens from a mark, with each change by who made it and its conversation', async () => {
    openMap(PAGES.map((p) => (p.id === 'market' ? { ...p, path: 'market' } : p)));
    fireEvent.click(mark('guides'));
    const changes = await within(panel()).findByRole('region', { name: 'Changes' });
    const [byPerson, byAgent] = within(changes).getAllByRole('listitem');
    expect(byPerson).toHaveTextContent(/^A person changed the page/);
    expect(within(byPerson as HTMLElement).queryByRole('link')).toBeNull();
    expect(byAgent).toHaveTextContent(/^Writer wrote the page/);
    expect(within(byAgent as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/#thread=t%2F1',
    );
    expect(await within(panel()).findByText('Checked twice')).toBeInTheDocument();
    expect(within(panel()).getByText('See guides')).toBeInTheDocument();

    // A link in the text opens that page here.
    fireEvent.click(await within(panel()).findByRole('link', { name: 'the market' }));
    expect(screen.getByRole('complementary', { name: 'Page: market' })).toBeInTheDocument();
    expect(await within(panel()).findByRole('alert')).toHaveTextContent('Could not load');

    fireEvent.click(screen.getByRole('button', { name: 'Close page' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(mark('market')).toHaveFocus();
  });

  it('filters the Circle and Groups in the same way', () => {
    const old = 1_000;
    openMap([
      page('fresh', { topicId: 'fresh', updatedAt: now }),
      page('stale', { topicId: 'fresh', updatedAt: old }),
      page('mine', { topicId: 'fresh', updatedAt: old, updatedBy: 'user:me' }),
      page('read', { updatedAt: old, opens: { chat: { last: now, count: 1 } } }),
    ]);
    const shown = () =>
      [...document.querySelectorAll('[data-page-id]')]
        .map((el) => el.getAttribute('data-page-id'))
        .sort();
    const both = (expected: string[]) => {
      for (const view of ['Circle', 'Groups']) {
        fireEvent.click(screen.getByRole('button', { name: view }));
        expect(shown()).toEqual(expected);
      }
    };
    both(['fresh', 'mine', 'read', 'stale']);
    filter('Agents');
    both(['fresh', 'read', 'stale']);
    filter('The last 7 days');
    both(['fresh', 'read']);
    filter('People');
    expect(screen.getByRole('button', { name: 'Filter (2)' })).toBeInTheDocument();
    expect(screen.getByText('No pages match these filters.')).toBeInTheDocument();
    filter('Any time');
    both(['mine']);
    // Its topic keeps its name though the topic's own page is filtered out.
    expect(screen.getByRole('heading', { name: /^fresh/ })).toBeInTheDocument();
  });
});

const ids = (selector = '[data-page-id]') =>
  [...document.querySelectorAll(selector)].map((el) => el.getAttribute('data-page-id')).sort();

describe('the ask box', () => {
  const asked: string[] = [];
  const answer = (hits: string[]) => {
    asked.length = 0;
    const others = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const q = String(url).match(/knowledge\/search\?q=(.*)$/)?.[1];
      if (q === undefined) return others(url, init);
      asked.push(decodeURIComponent(q));
      return Promise.resolve(
        Response.json({
          hits: hits.map((id) => ({ pageId: id, name: id, excerpt: '', own: false, note: false })),
        }),
      );
    });
  };
  const ask = (question: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a page' }), {
      target: { value: question },
    });

  it('lights up the pages the search returns, in every view, and dims the rest', async () => {
    // The page itself and a note on it both matched: one page.
    answer(['market', 'guides', 'market']);
    openMap(PAGES);
    expect(ids('[data-found]')).toEqual([]);
    ask('what do we sell?');
    expect(await screen.findByText(/^2 pages found, the best match first/)).toBeInTheDocument();
    expect(asked).toEqual(['what do we sell?']);
    const list = screen.getByRole('list', { name: 'Pages found' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['market', 'guides']);
    expect(ids('[data-found]')).toEqual(['guides', 'market']);
    expect(mark('loose')).toHaveAttribute('data-dim');
    expect(mark('market')).not.toHaveAttribute('data-dim');
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    expect(ids()).toEqual(['guides', 'loose', 'market']);
    expect(ids('[data-found]')).toEqual(['guides', 'market']);

    // A page the filters leave out is counted, not dropped without a word.
    filter('Agents');
    expect(screen.getByText(/1 of them is not in this view/)).toBeInTheDocument();

    ask('');
    expect(screen.queryByText(/pages found/)).toBeNull();
    expect(ids('[data-found]')).toEqual([]);
  });

  it('finds a page by its name first, also one the search leaves out', async () => {
    answer(['guides']);
    openMap([...PAGES, page('Refunds', { test: true })]);
    ask('refund');
    expect(await screen.findByText(/^2 pages found/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Pages found' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Refunds', 'guides']);
    expect(ids('[data-found]')).toEqual(['Refunds', 'guides']);
  });

  it('says that no page was found', async () => {
    answer([]);
    openMap(PAGES);
    ask('zebra');
    expect(await screen.findByText(/^No page was found\./)).toBeInTheDocument();
    expect(mark('guides')).toHaveAttribute('data-dim');
  });
});

describe('a line between two pages', () => {
  it('goes around the agent in the middle, also between pages right across from it', () => {
    for (const [a, b] of [
      [
        { x: 100, y: 0, r: 9 },
        { x: -100, y: 0, r: 9 },
      ],
      [
        { x: 30, y: 200, r: 9 },
        { x: 40, y: -110, r: 9 },
      ],
      [
        { x: 0, y: 150, r: 9 },
        { x: 120, y: 90, r: 9 },
      ],
    ] as const) {
      const [cx = 0, cy = 0] = (
        linkPath(a, b)
          .match(/Q(\S+) (\S+)/)
          ?.slice(1) ?? []
      ).map(Number);
      for (let t = 0; t <= 1; t += 0.05) {
        const at = (p: number, c: number, q: number) =>
          (1 - t) ** 2 * p + 2 * t * (1 - t) * c + t ** 2 * q;
        expect(Math.hypot(at(a.x, cx, b.x), at(a.y, cy, b.y))).toBeGreaterThan(60);
      }
    }
  });
});

describe('Links', () => {
  it('shows pages within two steps, and selecting one moves it to the middle', () => {
    const link = (from: string, to: string): MapLink => ({ from, to, kind: 'body' });
    openMap(
      ['a', 'b', 'c', 'd', 'e'].map((id) => page(id)),
      [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('d', 'e')],
    );
    fireEvent.click(mark('a'));
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    expect(screen.getByRole('group', { name: 'Pages linked with a' })).toBeInTheDocument();
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(document.querySelectorAll('[data-link]')).toHaveLength(2);

    fireEvent.click(mark('c'));
    expect(screen.getByRole('group', { name: 'Pages linked with c' })).toBeInTheDocument();
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);

    // Closing the details leaves the page in the middle.
    fireEvent.click(screen.getByRole('button', { name: 'Close page' }));
    expect(screen.getByRole('group', { name: 'Pages linked with c' })).toBeInTheDocument();
  });

  it('says when a page has no links', () => {
    openMap([page('alone')]);
    fireEvent.click(screen.getByRole('button', { name: 'Links' }));
    expect(screen.getByText(/has no links to or from the pages shown/)).toBeInTheDocument();
  });
});

describe('conversations', () => {
  const TALKS: MapConversation[] = [
    {
      id: 't/1',
      title: 'Pricing questions',
      pages: [
        { pageId: 'market', agentId: 'chat', opened: now },
        { pageId: 'gone', agentId: 'chat', opened: now },
        { pageId: 'guides', agentId: 'writer', changed: 1 },
      ],
    },
    { id: 't2', title: '', pages: [{ pageId: 'loose', agentId: 'research', opened: now }] },
  ];
  const talks = () => screen.queryAllByRole('link', { name: /^Conversation: / });

  it('has a mark of its own that says what was done and links to it', () => {
    openMap(PAGES, [], TALKS);
    const [first, second] = talks();
    expect(first).toHaveAccessibleName(
      'Conversation: Pricing questions. Chat read market. Writer changed guides',
    );
    expect(first).toHaveAttribute('href', '/#thread=t%2F1');
    expect(first).toHaveAttribute('data-ring', 'Today');
    // Chat took no part in it.
    expect(second).toHaveAccessibleName('Conversation: Untitled chat. Research read loose');
    expect(second).toHaveAttribute('data-ring', 'Longer ago');

    // The arrow keys go on from the pages to them, and back around.
    act(() => mark('loose').focus());
    fireEvent.keyDown(mark('loose'), { key: 'ArrowRight' });
    expect(first).toHaveFocus();
    expect(screen.getByTestId('page-card')).toHaveTextContent('Conversation: Pricing questions');
    fireEvent.keyDown(first as Element, { key: 'ArrowRight' });
    fireEvent.keyDown(second as Element, { key: 'ArrowRight' });
    expect(mark('guides')).toHaveFocus();
  });

  it('is listed under its topic in Groups, and can be turned off', () => {
    openMap(PAGES, [], TALKS);
    fireEvent.click(screen.getByRole('button', { name: 'Groups' }));
    const market = within(screen.getByRole('region', { name: 'market' }));
    expect(market.getByRole('link', { name: /^Pricing questions/ })).toHaveAttribute(
      'href',
      '/#thread=t%2F1',
    );
    filter('Show your conversations');
    expect(market.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Circle' }));
    expect(talks()).toEqual([]);
    expect(screen.queryByText('One of your conversations')).toBeNull();
  });

  it('arrives live, and goes when its page is filtered out', () => {
    openMap(PAGES);
    expect(screen.queryByRole('group', { name: 'Conversations' })).toBeNull();
    emit('knowledge', 'update', { pages: [], removed: [], conversations: TALKS });
    expect(talks()).toHaveLength(2);
    filter('People');
    expect(talks().map((t) => t.dataset.threadId)).toEqual(['t/1']);
  });
});

describe('a large map', () => {
  const asked: string[] = [];
  const LISTS: Record<string, MapPage[]> = {
    chat: [page('guides', { topicId: 'guides', opens: { chat: { last: now, count: 3 } } })],
    research: [],
  };
  beforeEach(() => {
    asked.length = 0;
    const others = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const [, agent, id] = String(url).match(/knowledge\/pages(?:\?agent=(.+)|\/(.+))$/) ?? [];
      if (agent) {
        asked.push(agent);
        return Promise.resolve(
          Response.json({ pages: LISTS[agent], total: 1, links: [], conversations: [] }),
        );
      }
      if (id === 'far') {
        const far = page('far', { topicId: 'guides', name: 'Far away' });
        const near = page('near', { name: 'Not on the map' });
        return Promise.resolve(
          Response.json({
            ...(DETAILS.guides as object),
            page: { ...far, version: 1, body: 'Text' },
            linksTo: [],
            linkedFrom: ['near'],
            linkedFromTotal: 1_201,
            related: [near],
          }),
        );
      }
      if (String(url).includes('knowledge/search')) {
        const hit = { pageId: 'far', name: 'Far away', excerpt: '', own: false, note: false };
        return Promise.resolve(Response.json({ hits: [hit] }));
      }
      return others(url, init);
    });
    render(<KnowledgeMap />);
    emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
    const totals = {
      ...totalsOf([
        ...(LISTS.chat ?? []),
        page('m', {
          opens: { zed: { last: 1, count: 1 }, research: { last: 1, count: 1 } },
        }),
      ]),
      pages: 10_000,
    };
    emit('knowledge', 'snapshot', { totals, heartbeatMs: 60_000 });
  });

  it('loads the pages of the agent in the middle, and says how many there are in all', async () => {
    expect(screen.getByText('Loading the pages Chat has read…')).toBeInTheDocument();
    expect(await screen.findByText(/^Showing the 1 pages Chat reads most/)).toHaveTextContent(
      'of 10,000 in all.',
    );
    expect(ids()).toEqual(['guides']);
    // Agents come from the totals, not from the pages that happen to be loaded.
    expect(screen.getByRole('button', { name: /Zed$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Research$/ }));
    expect(
      await screen.findByText('Research has not read any of the 10,000 pages yet.'),
    ).toBeInTheDocument();
    expect(asked).toEqual(['chat', 'research']);
  });

  it('opens a page that is not loaded, with the names of the pages linked to it', async () => {
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Find a page' }), {
      target: { value: 'far' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Far away' }));
    const panel = await screen.findByRole('complementary', { name: 'Page: Far away' });
    expect(within(panel).getByRole('button', { name: 'Not on the map' })).toBeInTheDocument();
    expect(within(panel).getByText(/And 1,200 more that link to this page/)).toBeInTheDocument();
  });
});
