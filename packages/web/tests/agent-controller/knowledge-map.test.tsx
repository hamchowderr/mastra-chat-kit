import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import {
  colored,
  emit,
  face,
  fakeFeeds,
  filter,
  ids,
  lead,
  line,
  mark,
  openMap,
  page,
  row,
  shares,
  status,
} from './map-harness';
import { totalsOf } from './map-start';

// The knowledge page with every agent on one map (bead mastra-chat-kit-m7r.13), fed by the map's and the monitor's
// live feeds.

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

beforeEach(fakeFeeds);
afterEach(() => vi.unstubAllGlobals());

describe('KnowledgeMap', () => {
  it('shows every agent at once, and each page as shares of the agents that read it', () => {
    openMap([
      ...PAGES,
      page('shared', {
        opens: { chat: { last: now, count: 1 }, writer: { last: now, count: 5 } },
      }),
      page('unread'),
    ]);
    for (const name of ['Chat', 'Research', 'Writer']) expect(face(name)).toBeInTheDocument();
    expect(shares('shared')).toEqual(['writer', 'chat']);
    expect(shares('market')).toEqual(['research']);
    expect(shares('unread')).toEqual([]);
    expect(mark('shared')).toHaveAccessibleName('shared. No topic yet. Read by Writer and Chat');
    expect(mark('unread')).toHaveAccessibleName(/Nobody reads it/);
    expect(screen.getByText('Nobody reads these')).toBeInTheDocument();
    expect(lead()).toHaveTextContent(
      /sits nearest the agents that read it most\. shared is shared the widest, by 2 of your \d agents\./,
    );
  });

  it("gives an agent's share the color of its face", () => {
    openMap(PAGES);
    const color = (el: Element | null | undefined) => el?.outerHTML.match(/text-\[(#\w+)\]/)?.[1];
    const chat = color(face('Chat'));
    expect(chat).toBeDefined();
    expect(color(mark('guides').querySelector('[data-share="chat"]'))).toBe(chat);
    expect(color(row('Chat'))).toBe(chat);
    const research = color(face('Research'));
    expect(research).not.toBe(chat);
    expect(color(mark('market').querySelector('[data-share="research"]'))).toBe(research);
  });

  it('leaves only the share of the agent that is pointed at or has the focus lit', () => {
    openMap([
      ...PAGES,
      page('shared', {
        opens: { chat: { last: now, count: 1 }, writer: { last: now, count: 5 } },
      }),
    ]);
    const everyone = () => {
      expect(colored('shared')).toEqual(['writer', 'chat']);
      expect(mark('market')).not.toHaveAttribute('data-dim');
    };
    const onlyChat = () => {
      expect(colored('shared')).toEqual(['chat']);
      expect(mark('market')).toHaveAttribute('data-dim');
      expect(mark('guides')).not.toHaveAttribute('data-dim');
      expect(face('Research')).toHaveAttribute('data-dim');
    };
    everyone();
    for (const agent of [face('Chat'), row('Chat')]) {
      fireEvent.mouseEnter(agent);
      onlyChat();
      fireEvent.mouseLeave(agent);
      everyone();
      // jsdom knows no keyboard: it takes no focus for a visible one.
      const matches = vi.spyOn(agent, 'matches').mockReturnValue(true);
      act(() => agent.focus());
      matches.mockRestore();
      onlyChat();
      act(() => agent.blur());
      everyone();
    }
    // Picked, it stays so.
    fireEvent.click(row('Chat'));
    onlyChat();
    expect(lead()).toHaveTextContent('Chat has read 3 pages.');
    fireEvent.click(row('Everyone'));
    everyone();
  });

  it("marks a page that changed since an agent read it, but not with the agent's own change", () => {
    const read = { chat: { last: 10, count: 1 }, writer: { last: 30, count: 1 } };
    openMap(
      [
        page('changed', { updatedAt: 20, opens: read }),
        page('own', { updatedAt: 20, updatedBy: 'agent:chat', opens: read }),
        // Made-up reads can be older than their page.
        page('new', { createdAt: 20, updatedAt: 20, updatedBy: 'user:me', opens: read }),
      ].map((p) => (p.id === 'changed' ? { ...p, updatedBy: 'user:me' } : p)),
    );
    expect(within(mark('changed')).getByTestId('changed-dot')).toBeInTheDocument();
    expect(mark('changed')).toHaveAccessibleName(/Changed since Chat read it$/);
    for (const name of ['own', 'new']) {
      expect(within(mark(name)).queryByTestId('changed-dot')).toBeNull();
    }
  });

  it('draws lines from the open page to its readers and its linked pages', () => {
    openMap(PAGES, [{ from: 'guides', to: 'loose', kind: 'body' }]);
    expect(document.querySelector('[data-link]')).toBeNull();
    fireEvent.click(mark('guides'));
    expect(document.querySelector('[data-link]')).toHaveAttribute('data-link', 'guides loose');
    expect(screen.getAllByTestId('reads-line').map((el) => el.dataset.agent)).toEqual(['chat']);
    expect(mark('market')).toHaveAttribute('data-dim');
    expect(mark('loose')).not.toHaveAttribute('data-dim');
    expect(lead()).toHaveTextContent('guides is read by Chat.');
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
    expect(line()).toHaveAttribute('data-agent', 'chat');
    expect(row('Chat')).toHaveTextContent('Reading a');
    open('b', Date.now() + 1);
    expect(line()).toHaveAttribute('data-page', 'b');
    // The pause button stops it.
    expect(line()).toHaveAttribute('data-moving');
    fireEvent.click(screen.getByRole('button', { name: 'Pause motion' }));
    expect(line()).not.toHaveAttribute('data-moving');
    emit('monitor', 'status', status({ status: 'success' }));
    expect(line()).toBeNull();
  });

  it('links to the chat and the monitor', () => {
    openMap(PAGES);
    expect(screen.getByRole('link', { name: 'Chat' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Monitor' })).toHaveAttribute('href', '/monitor');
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
    const drawing = screen.getByRole('group', { name: 'Pages on the map' });
    const marks = within(drawing).getAllByRole('button');
    expect(marks.filter((m) => m.tabIndex === 0)).toHaveLength(1);
    act(() => marks[0]?.focus());
    fireEvent.keyDown(marks[0] as Element, { key: 'ArrowRight' });
    expect(marks[1]).toHaveFocus();
    expect(marks[1]).toHaveAccessibleName(/^loose\./);
    expect(screen.getByTestId('page-card')).toHaveTextContent(/looseNo topic yetRead by Chat/);
    fireEvent.click(marks[1] as Element);
    expect(screen.getByRole('complementary', { name: 'Page: loose' })).toBeInTheDocument();
    fireEvent.keyDown(marks[1] as Element, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();

    const agents = within(screen.getByRole('group', { name: 'Agents around the map' }));
    const faces = agents.getAllByRole('button');
    expect(faces.filter((f) => f.tabIndex === 0)).toHaveLength(1);
    act(() => faces[0]?.focus());
    fireEvent.keyDown(faces[0] as Element, { key: 'ArrowLeft' });
    expect(faces.at(-1)).toHaveFocus();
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

  it('lists who reads the page, how often, and who missed its last change', async () => {
    openMap([
      page('guides', {
        updatedAt: now - 1000,
        updatedBy: 'user:me',
        opens: { chat: { last: now, count: 3 }, writer: { last: 5, count: 1 } },
      }),
    ]);
    fireEvent.click(mark('guides'));
    const list = await within(panel()).findByRole('region', { name: 'Who reads it' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent(/^Chat3 times, last today/);
    expect(first).not.toHaveTextContent('Has not read the last change');
    expect(second).toHaveTextContent(/^Writeronce, last .*Has not read the last change$/);
  });

  it('filters by writer and by recent use', () => {
    const old = 1_000;
    openMap([
      page('fresh', { topicId: 'fresh', updatedAt: now }),
      page('stale', { topicId: 'fresh', updatedAt: old }),
      page('mine', { topicId: 'fresh', updatedAt: old, updatedBy: 'user:me' }),
      page('read', { updatedAt: old, opens: { writer: { last: now, count: 1 } } }),
    ]);
    expect(ids()).toEqual(['fresh', 'mine', 'read', 'stale']);
    filter('Agents');
    expect(ids()).toEqual(['fresh', 'read', 'stale']);
    filter('The last 7 days');
    expect(ids()).toEqual(['fresh', 'read']);
    filter('People');
    expect(screen.getByRole('button', { name: 'Filter (2)' })).toBeInTheDocument();
    expect(screen.getByText('No pages match these filters.')).toBeInTheDocument();
    filter('Any time');
    expect(ids()).toEqual(['mine']);
  });
});

describe('the ask box', () => {
  const asked: string[] = [];
  const answer = (matches: string[], related: string[] = [], more?: true) => {
    asked.length = 0;
    const others = globalThis.fetch;
    const named = (ids: string[]) => ids.map((id) => ({ id, name: id }));
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const q = String(url).match(/knowledge\/find\?q=(.*)$/)?.[1];
      if (q === undefined) return others(url, init);
      asked.push(decodeURIComponent(q));
      return Promise.resolve(
        Response.json({ matches: named(matches), related: named(related), more }),
      );
    });
  };
  const ask = (question: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a page' }), {
      target: { value: question },
    });
  const listed = (name: string) =>
    within(screen.getByRole('list', { name }))
      .getAllByRole('button')
      .map((b) => b.textContent);

  it('lights up the pages with the words, and dims the rest', async () => {
    answer(['market', 'guides']);
    openMap(PAGES);
    expect(ids('[data-found]')).toEqual([]);
    ask('what we sell');
    expect(await screen.findByText('2 pages found.')).toBeInTheDocument();
    expect(asked).toEqual(['what we sell']);
    expect(listed('Pages found')).toEqual(['market', 'guides']);
    expect(screen.queryByRole('region', { name: 'Might be related' })).toBeNull();
    expect(ids('[data-found]')).toEqual(['guides', 'market']);
    expect(mark('loose')).toHaveAttribute('data-dim');
    expect(mark('market')).not.toHaveAttribute('data-dim');

    // A page the filters leave out is counted, not dropped without a word.
    filter('Agents');
    expect(screen.getByText(/1 of them is not on the map/)).toBeInTheDocument();

    ask('');
    expect(screen.queryByText(/pages found/)).toBeNull();
    expect(ids('[data-found]')).toEqual([]);
  });

  it('lists pages that are only related apart, and does not light them up', async () => {
    answer(['market'], ['guides']);
    openMap(PAGES);
    ask('refund');
    expect(await screen.findByText('1 page found.')).toBeInTheDocument();
    expect(listed('Pages found')).toEqual(['market']);
    expect(screen.getByRole('region', { name: 'Might be related' })).toBeInTheDocument();
    expect(listed('Pages that might be related')).toEqual(['guides']);
    expect(ids('[data-found]')).toEqual(['market']);
    expect(mark('guides')).toHaveAttribute('data-dim');
  });

  it('says that no page was found, or that there may be more', async () => {
    answer([]);
    openMap(PAGES);
    ask('zebra');
    expect(await screen.findByText(/^No page has that/)).toBeInTheDocument();
    expect(mark('guides')).toHaveAttribute('data-dim');
    answer(['guides'], [], true);
    ask('a');
    expect(await screen.findByText(/There may be more/)).toBeInTheDocument();
  });
});

describe('a large map', () => {
  const asked: string[] = [];
  const LISTS: Record<string, MapPage[]> = {
    '': [page('guides', { topicId: 'guides', opens: { chat: { last: now, count: 3 } } })],
    research: [page('market', { opens: { research: { last: 1, count: 1 } } })],
  };
  beforeEach(() => {
    asked.length = 0;
    const others = globalThis.fetch;
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const [, agent, id] =
        String(url).match(/knowledge\/pages(?:(?:\?agent=(.+))?|\/(.+))$/) ?? [];
      if (String(url).includes('knowledge/pages') && !id) {
        // The agent's card asks for its own counts.
        if (!agent?.includes('&')) asked.push(agent ?? '');
        const list = LISTS[agent ?? ''] ?? [];
        return Promise.resolve(
          Response.json({ pages: list, total: list.length, links: [], topics: [], agents: [] }),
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
      if (String(url).includes('knowledge/find')) {
        const matches = [{ id: 'far', name: 'Far away' }];
        return Promise.resolve(Response.json({ matches, related: [] }));
      }
      return others(url, init);
    });
    render(<KnowledgeMap />);
    emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
    const totals = {
      ...totalsOf([
        ...(LISTS[''] ?? []),
        page('m', {
          opens: { zed: { last: 1, count: 1 }, research: { last: 1, count: 1 } },
        }),
      ]),
      pages: 10_000,
    };
    emit('knowledge', 'snapshot', { totals, heartbeatMs: 60_000 });
  });

  it('draws its topics at once from the counts, and loads the pages of a picked agent', async () => {
    expect(ids()).toEqual(['t:', 't:guides']);
    expect(lead()).toHaveTextContent('10,000 pages in 2 topics.');
    // Agents come from the totals, not from the pages that happen to be loaded.
    expect(row('Zed')).toBeInTheDocument();
    fireEvent.click(row('Research'));
    await vi.waitFor(() => expect(asked).toEqual(['', 'research']));
    await vi.waitFor(() => expect(ids()).toEqual(['market']));
    expect(lead()).toHaveTextContent('Research has read 1 page.');
  });

  it('opens a page that is not loaded, with the names of the pages linked to it', async () => {
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Find a page' }), {
      target: { value: 'far' },
    });
    // It is in one of the topics the map shows.
    expect(await screen.findByText('1 page found.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Far away' }));
    const panel = await screen.findByRole('complementary', { name: 'Page: Far away' });
    expect(within(panel).getByRole('button', { name: 'Not on the map' })).toBeInTheDocument();
    expect(within(panel).getByText(/And 1,200 more that link to this page/)).toBeInTheDocument();
  });
});
