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

  it('is usable by keyboard: one Tab stop, arrows between pages, Enter keeps the card', () => {
    openMap(PAGES);
    const drawing = screen.getByRole('group', { name: 'Pages around Chat' });
    const marks = within(drawing).getAllByRole('button');
    expect(marks.filter((m) => m.tabIndex === 0)).toHaveLength(1);
    act(() => marks[0]?.focus());
    fireEvent.keyDown(marks[0] as Element, { key: 'ArrowRight' });
    expect(marks[1]).toHaveFocus();
    fireEvent.keyDown(marks[1] as Element, { key: 'Enter' });
    act(() => marks[1]?.blur());
    expect(screen.getByTestId('page-card')).toHaveTextContent(
      /marketmarketChat never opened itWritten by a person/,
    );
    fireEvent.keyDown(marks[1] as Element, { key: 'Escape' });
    expect(screen.queryByTestId('page-card')).toBeNull();
  });
});
