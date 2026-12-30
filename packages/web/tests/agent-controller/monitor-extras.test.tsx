import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  costLine,
  isUnread,
  markThreadSeen,
  summaryLine,
  useMonitorAlerts,
  useSeen,
} from '@/lib/agent-controller/monitor-extras';
import type { MonitorCard } from '@/lib/agent-controller/use-agent-monitor';

// The monitor's extras (docs/agent-monitor.md, "Gaps still open"): unread, counts, cost,
// and alerts only while the tab is hidden.

const card = (over: Partial<MonitorCard> & { threadId: string }): MonitorCard => ({
  title: 'A thread',
  agentName: 'Research',
  agentId: 'research',
  work: true,
  status: 'working',
  since: 1000,
  ...over,
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('unread', () => {
  it('marks a finished result unread until the thread is opened after it finished', () => {
    const done = card({ threadId: 't1', status: 'done', since: 5000 });
    expect(isUnread(done, undefined)).toBe(true);
    expect(isUnread(done, 4000)).toBe(true);
    expect(isUnread(done, 6000)).toBe(false);
    expect(isUnread(card({ threadId: 't2', status: 'working' }), undefined)).toBe(false);
    expect(isUnread(card({ threadId: 't3', status: 'failed', since: 5000 }), undefined)).toBe(true);
  });

  it('opening a thread anywhere updates the monitor', () => {
    const { result } = renderHook(() => useSeen());
    expect(result.current.t1).toBeUndefined();
    act(() => markThreadSeen('t1', 7000));
    expect(result.current.t1).toBe(7000);
  });
});

describe('counts', () => {
  it('puts what needs the user first and leaves resting agents out', () => {
    const cards = [
      card({ threadId: 'a', status: 'working' }),
      card({ threadId: 'b', status: 'needs-you' }),
      card({ threadId: 'c', status: 'working' }),
      card({ threadId: 'd', status: 'done' }),
      card({ threadId: 'e', status: 'failed' }),
    ];
    expect(summaryLine(cards, 1)).toBe('1 needs you · 1 failed · 2 working · 1 unread');
    expect(summaryLine([card({ threadId: 'd', status: 'done' })])).toBe('');
  });
});

describe('cost', () => {
  it('shows money when Mastra priced the model, else tokens alone', () => {
    expect(costLine({ tokens: 12_400, cost: 0.4213, unit: 'usd' })).toBe('$0.42 · 12k tokens');
    expect(costLine({ tokens: 800 })).toBe('800 tokens');
    expect(costLine({ tokens: 2_500_000, cost: 0.004, unit: 'usd' })).toBe('$0.0040 · 2.5M tokens');
    expect(costLine(undefined)).toBeUndefined();
  });
});

describe('alerts', () => {
  const setup = (hidden: boolean) => {
    const shown: Array<{ title: string; options?: NotificationOptions; close: () => void }> = [];
    class FakeNotification {
      static permission: NotificationPermission = 'granted';
      static requestPermission = async () => 'granted' as NotificationPermission;
      onclick: (() => void) | null = null;
      close = vi.fn();
      constructor(title: string, options?: NotificationOptions) {
        shown.push({ title, ...(options ? { options } : {}), close: this.close });
      }
    }
    vi.stubGlobal('Notification', FakeNotification);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    localStorage.setItem('chat-kit:monitor-alerts', 'on');
    return shown;
  };

  it('alerts once per change into Waiting on you while the tab is hidden', () => {
    const shown = setup(true);
    const working = [card({ threadId: 't1', status: 'working' })];
    const waiting = [card({ threadId: 't1', status: 'needs-you', ask: 'ls -la' })];
    const { rerender } = renderHook(({ cards }) => useMonitorAlerts(cards), {
      initialProps: { cards: working },
    });
    rerender({ cards: waiting });
    rerender({ cards: [...waiting] });
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe('Research is waiting on you');
    expect(shown[0]?.options).toMatchObject({ body: 'A thread: ls -la', tag: 'monitor:t1' });
  });

  it('stays quiet while the user is looking at the tab, or for routine changes', () => {
    const shown = setup(false);
    const { rerender } = renderHook(({ cards }) => useMonitorAlerts(cards), {
      initialProps: { cards: [card({ threadId: 't1', status: 'working' })] },
    });
    rerender({ cards: [card({ threadId: 't1', status: 'needs-you' })] });
    expect(shown).toHaveLength(0);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    rerender({ cards: [card({ threadId: 't1', status: 'done' })] });
    expect(shown).toHaveLength(0);
  });
});
