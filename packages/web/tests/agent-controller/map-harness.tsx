import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import type { AgentStatusRecord } from '@/lib/agent-controller/use-agent-monitor';
import type { MapLink, MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { fakeController } from './fake-controller';
import { startOf } from './map-start';

// The knowledge page in a test, fed by the map's and the monitor's live feeds.

export const page = (id: string, over: Partial<MapPage> = {}): MapPage => ({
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
export const emit = (feed: 'knowledge' | 'monitor', type: string, data: unknown) =>
  act(() => {
    const source = FakeEventSource.all.findLast((s) => s.url.includes(feed));
    source?.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent);
  });
export const status = (over: Partial<AgentStatusRecord>): AgentStatusRecord => ({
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

export const openMap = (pages: MapPage[], links: MapLink[] = []) => {
  render(<KnowledgeMap />);
  emit('monitor', 'snapshot', { records: [], heartbeatMs: 60_000 });
  emit('knowledge', 'snapshot', {
    ...startOf(pages, links),
    heartbeatMs: 60_000,
  });
};
export const mark = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}\\.`) });
/** Picks an option behind the Filter button, and closes it again. */
export const filter = (option: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
  const choices = screen.getByRole('dialog', { name: 'Filter' });
  fireEvent.click(within(choices).getByLabelText(option));
  fireEvent.keyDown(choices, { key: 'Escape' });
};
export const line = () => screen.queryByTestId('open-line');
/** An agent's row in the list, and its place on the map. */
export const row = (name: string) =>
  within(screen.getByRole('navigation', { name: 'Agents' }))
    .getAllByRole('button')
    .find((b) => b.textContent?.includes(name)) as HTMLElement;
export const face = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name} on the map`) });
/** Who has a share in a page's pie, and which of those are in color. */
export const shares = (name: string) =>
  [...mark(name).querySelectorAll('[data-share]')].map((el) => el.getAttribute('data-share'));
export const colored = (name: string) =>
  [...mark(name).querySelectorAll('[data-share]')]
    .filter((el) => el.getAttribute('class')?.includes('text-[#'))
    .map((el) => el.getAttribute('data-share'));
export const lead = () => document.querySelector('p[aria-live]');

/** The marks on the map, by id. */
export const ids = (selector = '[data-mark-id]') =>
  [...document.querySelectorAll(selector)].map((el) => el.getAttribute('data-mark-id')).sort();

/** Before each test; `vi.unstubAllGlobals` after it. */
export function fakeFeeds() {
  FakeEventSource.all = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  fakeController({});
}
