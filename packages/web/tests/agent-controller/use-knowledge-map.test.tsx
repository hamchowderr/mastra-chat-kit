import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MapPage, useKnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { startOf, totalsOf } from './map-start';

// The knowledge map's live state (bead mastra-chat-kit-m7r.3): the snapshot, then updates,
// and a lost connection noticed by its missing heartbeats.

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
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown = {}) {
    act(() => this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent));
  }
}
const latest = () => FakeEventSource.all.at(-1) as FakeEventSource;

beforeEach(() => {
  FakeEventSource.all = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useKnowledgeMap', () => {
  it('starts with the snapshot and applies changes, opens and removals without a reload', () => {
    const { result } = renderHook(() => useKnowledgeMap());
    expect(latest().url).toBe('/api/agent-controller/knowledge/feed');
    expect(result.current).toMatchObject({ map: undefined, connected: false });

    const link = { from: 'a', to: 'b', kind: 'body' as const };
    latest().emit('snapshot', { ...startOf([page('a'), page('b')], [link]), heartbeatMs: 1000 });
    expect(result.current.connected).toBe(true);
    expect(result.current.map).toEqual({
      totals: totalsOf([page('a'), page('b')]),
      pages: [page('a'), page('b')],
      links: [link],
    });

    const opened = page('a', { opens: { chat: { last: 5, count: 1 } } });
    latest().emit('update', { pages: [opened, page('c')], removed: [] });
    expect(result.current.map?.pages).toEqual([opened, page('b'), page('c')]);
    expect(result.current.map?.links).toEqual([link]);

    latest().emit('update', { pages: [], removed: ['b'] });
    expect(result.current.map?.pages.map((p) => p.id)).toEqual(['a', 'c']);
    expect(result.current.map?.links).toEqual([]);
  });

  it('says the connection is lost when heartbeats stop, and starts afresh when it returns', () => {
    const { result, unmount } = renderHook(() => useKnowledgeMap());
    const first = latest();
    first.emit('snapshot', { ...startOf([page('a')]), heartbeatMs: 1000 });
    act(() => void vi.advanceTimersByTime(2000));
    first.emit('heartbeat');
    act(() => void vi.advanceTimersByTime(2000));
    expect(result.current.connected).toBe(true);

    act(() => void vi.advanceTimersByTime(600));
    expect(result.current.connected).toBe(false);
    expect(first.closed).toBe(true);
    // The last known map stays until a new one comes.
    expect(result.current.map?.pages).toHaveLength(1);

    expect(latest()).not.toBe(first);
    latest().emit('snapshot', { ...startOf([page('z')]), heartbeatMs: 1000 });
    expect(result.current.connected).toBe(true);
    expect(result.current.map?.pages.map((p) => p.id)).toEqual(['z']);
    unmount();
    expect(latest().closed).toBe(true);
  });

  it('replaces the links out of the pages an update names, and keeps the others', () => {
    const { result } = renderHook(() => useKnowledgeMap());
    const link = (from: string, to: string) => ({ from, to, kind: 'body' as const });
    const pages = [page('a'), page('b'), page('c')];
    latest().emit('snapshot', startOf(pages, [link('a', 'b'), link('b', 'c')]));
    const links = { of: ['a'], links: [link('a', 'c')] };
    latest().emit('update', { pages: [], removed: [], links });
    expect(result.current.map?.links).toEqual([link('b', 'c'), link('a', 'c')]);
  });

  it('keeps the totals of a large map and only the pages it was asked for', async () => {
    vi.useRealTimers();
    const read = (id: string, agentId: string) =>
      page(id, { opens: { [agentId]: { last: 1, count: 1 } } });
    let fails = true;
    const fetched = vi.fn(async (url: string) => {
      if (url.includes('research') && fails) throw new Error('offline');
      const agentId = url.split('agent=')[1] ?? '';
      return Response.json({
        pages: [read('a', agentId)],
        links: [],
        total: 7,
        topics: [],
        agents: [],
      });
    });
    vi.stubGlobal('fetch', fetched);
    const { result, rerender } = renderHook(({ agentId }) => useKnowledgeMap({ agentId }), {
      initialProps: { agentId: 'chat' },
    });
    const totals = totalsOf([read('a', 'chat'), read('b', 'research')]);
    latest().emit('snapshot', { totals, heartbeatMs: 60_000 });
    // The whole map, counted, until the pages asked for are here.
    expect(result.current).toMatchObject({ loading: true, map: { pages: [], totals } });
    expect(result.current.view).toMatchObject({ scope: {}, total: 2 });
    await vi.waitFor(() => expect(result.current.map?.pages.map((p) => p.id)).toEqual(['a']));
    expect(result.current.loading).toBe(false);
    expect(result.current.view).toMatchObject({ scope: { agentId: 'chat' }, total: 7 });

    // Another page that changed is kept aside, for what agents have open. What was asked for is
    // asked for again.
    vi.useFakeTimers();
    const [agent] = totals.agents;
    const before = fetched.mock.calls.length;
    latest().emit('update', {
      pages: [read('new', 'chat')],
      removed: [],
      totals: {
        ...totals,
        pages: 4,
        topics: [],
        agents: [{ ...agent, pages: 2 }],
        gone: { topics: [], agents: ['research'] },
      },
    });
    expect(result.current.map?.pages.map((p) => p.id)).toEqual(['a']);
    expect(result.current.map?.large?.recent.map((p) => p.id)).toEqual(['new']);
    expect(result.current.map?.totals.pages).toBe(4);
    expect(result.current.map?.totals.agents).toEqual([{ ...agent, pages: 2 }]);
    expect(result.current.map?.totals.topics).toEqual(totals.topics);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1_000)));
    expect(fetched.mock.calls.length).toBe(before + 1);
    expect(result.current.loading).toBe(false);

    // It asks again when the pages did not come.
    rerender({ agentId: 'research' });
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(result.current.loading).toBe(true);
    fails = false;
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(result.current.map?.pages[0]?.opens).toHaveProperty('research');
    expect(result.current.loading).toBe(false);
  });
});
