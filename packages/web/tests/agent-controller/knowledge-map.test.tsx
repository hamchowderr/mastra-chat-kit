import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import type { AgentStatusRecord } from '@/lib/agent-controller/use-agent-monitor';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { fakeController } from './fake-controller';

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

const openMap = (pages: MapPage[]) => {
  render(<KnowledgeMap />);
  emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
  emit('knowledge', 'snapshot', { pages, links: [], heartbeatMs: 60_000 });
};
const mark = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}\\.`) });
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
    expect(mark('market').dataset.ring).toBe('Longer');
    expect(mark('loose').dataset.ring).toBe('Longer');
    expect(screen.getByText('75%')).toBeInTheDocument();
    expect(screen.getByText(/guides took 75% of Chat’s page opens/)).toBeInTheDocument();
    expect(screen.getByText('No topic yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Research$/ }));
    expect(mark('guides').dataset.ring).toBe('Longer');
    expect(mark('market').dataset.ring).toBe('Today');
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('dashes the outline of a topic the agent never opened', () => {
    openMap(PAGES);
    expect(slice('market')).toHaveAttribute('stroke-dasharray');
    expect(slice('guides')).not.toHaveAttribute('stroke-dasharray');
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
    expect(screen.getByText(/Chat has “a” open now/)).toBeInTheDocument();
    open('b', Date.now() + 1);
    expect(line()).toHaveAttribute('data-page', 'b');
    emit('monitor', 'status', status({ status: 'success' }));
    expect(line()).toBeNull();
  });

  it('says when test data is shown, and only then', () => {
    openMap([page('a'), page('b', { test: true })]);
    expect(screen.getByText(/Showing test data: 1 of these 2 pages/)).toBeInTheDocument();
    emit('knowledge', 'update', { pages: [], removed: ['b'] });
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
      /marketmarketChat never opened itWritten by a person/,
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
    fireEvent.click(screen.getByRole('button', { name: 'Agents' }));
    both(['fresh', 'read', 'stale']);
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    both(['fresh', 'read']);
    fireEvent.click(screen.getByRole('button', { name: 'People' }));
    expect(screen.getByText('No pages match these filters.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Any time' }));
    both(['mine']);
    // Its topic keeps its name though the topic's own page is filtered out.
    expect(screen.getByRole('heading', { name: /^fresh/ })).toBeInTheDocument();
  });
});
