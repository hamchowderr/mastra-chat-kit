import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { emit, face, fakeFeeds, ids, lead, openMap, page, row } from './map-harness';
import { totalsOf } from './map-start';

// Agents side by side, the filters and the table (bead mastra-chat-kit-m7r.15).

const DAY = 24 * 3_600_000;
const now = Date.now();
const reads = (by: Record<string, number>) =>
  Object.fromEntries(Object.entries(by).map(([id, last]) => [id, { count: 1, last }]));
/** Changed an hour ago; read by chat before that, and by writer after it. */
const changed = { createdAt: 1, updatedAt: now - 3_600_000, updatedBy: 'user:me' };
const PAGES = [
  page('guides', { opens: reads({ chat: now - 3 * DAY, writer: now }), topicId: 'guides' }),
  page('stale', {
    opens: reads({ chat: now - 2 * DAY, writer: now }),
    topicId: 'guides',
    ...changed,
  }),
  // The chat's own change.
  page('own', {
    opens: reads({ chat: now - 2 * DAY }),
    topicId: 'guides',
    ...changed,
    updatedBy: 'agent:chat',
  }),
  page('wide', { opens: reads({ chat: now, writer: now, research: now }) }),
  page('solo', { opens: reads({ research: now }) }),
  page('unread'),
];
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const look = (name: RegExp) =>
  within(screen.getByRole('group', { name: 'Show only' })).getByRole('button', { name });
const lit = () => ids('[data-mark-id]:not([data-dim])');
const card = (name: string) => screen.getByRole('complementary', { name });
const region = (name: string) => screen.getByRole('region', { name });
const names = (el: HTMLElement) =>
  within(el)
    .getAllByRole('button')
    .map((b) => b.textContent);
const goBack = () => fireEvent.keyDown(window, { key: 'Escape' });
/** The table as a screen reader has it: each cell by its row's and its column's header. */
function table() {
  const el = screen.getByRole('table');
  const columns = within(el)
    .getAllByRole('columnheader')
    .map((c) => (c.querySelector('button')?.lastChild ?? c).textContent);
  return Object.fromEntries(
    within(el)
      .getAllByRole('row')
      .slice(1)
      .map((r) => [
        within(r).getByRole('rowheader').textContent,
        Object.fromEntries(
          within(r)
            .getAllByRole('cell')
            .map((c, i) => [columns[i + 1], c.textContent]),
        ),
      ]),
  );
}

beforeEach(fakeFeeds);
afterEach(() => vi.unstubAllGlobals());

describe('an agent’s card', () => {
  beforeEach(() => {
    openMap(PAGES);
    fireEvent.click(row('Chat'));
  });

  it('says what changed since it read it, whom it shares with, and what only it reads', () => {
    expect(card('Agent: Chat')).toHaveTextContent('Has read 4 of 6 pages');
    // Not the page the chat changed itself.
    expect(names(region('Changed since Chat read them'))).toEqual(['stale']);
    expect(names(region('Shares pages with'))).toEqual(['Writer3 pages', 'Research1 page']);
    expect(names(region('Only Chat reads'))).toEqual(['own']);
  });

  it('puts another agent beside it, with exactly the pages both have read', () => {
    fireEvent.click(within(region('Shares pages with')).getByRole('button', { name: /Writer/ }));
    expect(lead()).toHaveTextContent('Chat and Writer have both read 3 pages.');
    expect(lit()).toEqual(['guides', 'stale', 'wide']);
    expect(names(region('Both have read')).sort()).toEqual(['guides', 'stale', 'wide']);
    expect(card('Agents: Chat and Writer')).toHaveTextContent(
      'Chat has read 1 more that Writer has not. Writer has read 0 more that Chat has not.',
    );
    expect(face('Writer')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button('Back to Chat'));
    expect(card('Agent: Chat')).toBeInTheDocument();
  });

  it('shows its pages by when it read them, and goes back', () => {
    fireEvent.click(button('See when it read them'));
    expect(ids()).toEqual(['guides', 'own', 'stale', 'wide']);
    expect(lead()).toHaveTextContent('The closer a page is, the more recently Chat read it.');
    expect(screen.getByText('Last 7 days')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-unit-id]')).toHaveLength(1);
    goBack();
    expect(ids()).toHaveLength(6);
    expect(card('Agent: Chat')).toBeInTheDocument();
    goBack();
    expect(screen.queryByRole('complementary')).toBeNull();
  });
});

describe('the filters', () => {
  it('leave as many pages as they say, for everyone and for one agent', () => {
    openMap(PAGES);
    const check = () => {
      const buttons = within(screen.getByRole('group', { name: 'Show only' })).getAllByRole(
        'button',
      );
      for (const one of buttons) {
        fireEvent.click(one);
        expect(one).toHaveAttribute('aria-pressed', 'true');
        expect(lit()).toHaveLength(Number.parseInt(one.textContent ?? '', 10));
        fireEvent.click(one);
      }
      return buttons.map((b) => b.textContent);
    };
    expect(check()).toEqual([
      '1 changed since read',
      '1 shared by 3 or more',
      '2 only one agent reads',
      '1 nobody reads',
    ]);
    fireEvent.click(row('Writer'));
    // It read the changed page after the change.
    expect(check()).toEqual(['1 shared by 3 or more']);
  });

  it('close with Escape', () => {
    openMap(PAGES);
    fireEvent.click(look(/nobody/));
    expect(lead()).toHaveTextContent('1 page that no agent has read.');
    goBack();
    expect(look(/nobody/)).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('the table', () => {
  it('counts what the map shows, with a header for every cell', () => {
    openMap(PAGES);
    fireEvent.click(button('Table'));
    expect(table()).toEqual({
      guides: { Pages: '3', Chat: '3', Writer: '2', Research: '0' },
      'No topic yet': { Pages: '3', Chat: '1', Writer: '1', Research: '2' },
    });
    // The same pages as on the map: those both have read.
    fireEvent.click(row('Chat'));
    fireEvent.click(within(region('Shares pages with')).getByRole('button', { name: /Writer/ }));
    expect(table()).toMatchObject({ guides: { Pages: '2' }, 'No topic yet': { Pages: '1' } });
  });

  it('opens a topic to its pages, and a page to its card', () => {
    openMap(PAGES);
    fireEvent.click(button('Table'));
    const topic = button('guides');
    expect(topic).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(topic);
    expect(topic).toHaveAttribute('aria-expanded', 'true');
    expect(table().stale).toMatchObject({ Chat: 'Read', Writer: 'Read', Research: '' });
    fireEvent.click(button('stale'));
    expect(card('Page: stale')).toBeInTheDocument();
  });
});

describe('a large map', () => {
  it('asks the server for the card, the pair, the filter and the table', async () => {
    const asked: string[] = [];
    const others = globalThis.fetch;
    const list = (pages: MapPage[], total: number) => ({
      pages,
      total,
      links: [],
      topics: [],
      agents: [
        { id: 'chat', pages: 900 },
        { id: 'writer', pages: 400 },
      ],
      looks: { behind: 30, shared: 0, one: 0, nobody: 0 },
    });
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const [, what, query] = String(url).match(/knowledge\/(pages|table)\??(.*)$/) ?? [];
      if (!what) return others(url, init);
      asked.push(`${what} ${query}`);
      const rows = [{ topicId: 'guides', name: 'guides', pages: 900, by: { chat: 700 } }];
      return Promise.resolve(
        Response.json(
          what === 'table'
            ? { rows }
            : list(
                [PAGES[1] as MapPage],
                query?.includes('look=behind') ? 30 : query?.includes('look') ? 1 : 900,
              ),
        ),
      );
    });
    render(<KnowledgeMap />);
    emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
    emit('knowledge', 'snapshot', {
      totals: { ...totalsOf(PAGES), pages: 10_000 },
      heartbeatMs: 60_000,
    });
    fireEvent.click(row('Chat'));
    const all = await screen.findByRole('button', { name: 'See all 30 pages' });
    expect(asked).toContain('pages agent=chat&look=behind&limit=6');
    expect(
      screen.getByRole('heading', { name: 'Changed since Chat read them, 30' }),
    ).toBeInTheDocument();
    // Nothing more to see: a count, and no button.
    const alone = region('Only Chat reads');
    expect(within(alone).getByRole('heading')).toHaveTextContent('Only Chat reads, 1');
    expect(within(alone).queryByRole('button', { name: /^See all/ })).not.toBeInTheDocument();
    fireEvent.click(await within(region('Shares pages with')).findByRole('button'));
    await waitFor(() => expect(asked).toContain('pages agent=chat&with=writer'));
    expect(all).not.toBeInTheDocument();
    fireEvent.click(button('Back to Chat'));

    // Every one of them, as a list and on the map.
    fireEvent.click(await screen.findByRole('button', { name: 'See all 30 pages' }));
    await waitFor(() => expect(asked).toContain('pages agent=chat&look=behind'));
    expect(card('List: Changed since Chat read them')).toBeInTheDocument();
    goBack();
    goBack();

    fireEvent.click(button('Table'));
    await waitFor(() => expect(table().guides).toMatchObject({ Pages: '900', Chat: '700' }));
    expect(asked.some((a) => /^table agent=chat&columns=.*chat/.test(a))).toBe(true);
  });
});
