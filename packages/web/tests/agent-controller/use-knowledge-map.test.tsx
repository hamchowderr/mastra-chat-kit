import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MapPage, useKnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';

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
    expect(result.current).toEqual({ map: undefined, connected: false });

    const link = { from: 'a', to: 'b', kind: 'body' as const };
    latest().emit('snapshot', { pages: [page('a'), page('b')], links: [link], heartbeatMs: 1000 });
    expect(result.current.connected).toBe(true);
    expect(result.current.map).toEqual({
      conversations: [],
      pages: [page('a'), page('b')],
      links: [link],
    });

    const opened = page('a', { opens: { chat: { last: 5, count: 1 } } });
    latest().emit('update', { pages: [opened, page('c')], removed: [] });
    expect(result.current.map?.pages).toEqual([opened, page('b'), page('c')]);
    expect(result.current.map?.links).toEqual([link]);

    latest().emit('update', { pages: [], removed: ['b'], links: [] });
    expect(result.current.map?.pages.map((p) => p.id)).toEqual(['a', 'c']);
    expect(result.current.map?.links).toEqual([]);
  });

  it('says the connection is lost when heartbeats stop, and starts afresh when it returns', () => {
    const { result, unmount } = renderHook(() => useKnowledgeMap());
    const first = latest();
    first.emit('snapshot', { pages: [page('a')], links: [], heartbeatMs: 1000 });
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
    latest().emit('snapshot', { pages: [page('z')], links: [], heartbeatMs: 1000 });
    expect(result.current.connected).toBe(true);
    expect(result.current.map?.pages.map((p) => p.id)).toEqual(['z']);
    unmount();
    expect(latest().closed).toBe(true);
  });
});
