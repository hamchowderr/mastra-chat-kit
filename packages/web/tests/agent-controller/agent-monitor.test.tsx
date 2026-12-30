import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentMonitor } from '@/components/monitor/agent-monitor';
import { toolMark } from '@/lib/agent-controller/tool-marks';
import {
  type AgentStatusRecord,
  announcementFor,
  buildCards,
  cardStatus,
  DEFAULT_QUIET_MS,
  DEFAULT_QUIET_TOOL_MS,
} from '@/lib/agent-controller/use-agent-monitor';
import { fakeController } from './fake-controller';

// The agent monitor (bead mastra-chat-kit-0z6): the server's status feed as cards, waiting
// ones first, approve / decline / stop through Mastra's built-in session routes.

const rec = (over: Partial<AgentStatusRecord> & { threadId: string }): AgentStatusRecord => ({
  resourceId: 'me',
  sessionId: 'me',
  status: 'idle',
  since: 0,
  toolCount: 0,
  lastSignalAt: 0,
  ...over,
});

/** An EventSource the test drives: `emit('status', record)`. */
class FakeEventSource {
  static last: FakeEventSource | undefined;
  listeners = new Map<string, (e: MessageEvent) => void>();
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.last = this;
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent);
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  FakeEventSource.last = undefined;
});

describe('card status', () => {
  it('maps every run status, and a quiet run by how long it has been silent', () => {
    const now = 10 * 60_000;
    expect(
      cardStatus(rec({ threadId: 't', status: 'running', lastSignalAt: now }), now, true),
    ).toBe('working');
    expect(
      cardStatus(
        rec({ threadId: 't', status: 'running', lastSignalAt: now - 3 * 60_000 }),
        now,
        true,
      ),
    ).toBe('quiet');
    // A tool can run longer before it counts as quiet.
    expect(
      cardStatus(
        rec({ threadId: 't', status: 'running', tool: 'x', lastSignalAt: now - 3 * 60_000 }),
        now,
        true,
      ),
    ).toBe('working');
    expect(cardStatus(rec({ threadId: 't', status: 'suspended' }), now, true)).toBe('needs-you');
    expect(cardStatus(rec({ threadId: 't', status: 'success' }), now, true)).toBe('done');
    expect(cardStatus(rec({ threadId: 't', status: 'failed' }), now, true)).toBe('failed');
    expect(cardStatus(rec({ threadId: 't', status: 'aborted' }), now, true)).toBe('stopped');
    expect(cardStatus(rec({ threadId: 't', status: 'interrupted' }), now, true)).toBe('stopped');
    expect(cardStatus(rec({ threadId: 't', status: 'idle' }), now, true)).toBe('sleeping');
    expect(cardStatus(rec({ threadId: 't', status: 'running' }), now, false)).toBe('no-signal');
  });

  it('puts waiting agents first, and adds queued work threads from the thread list', () => {
    const cards = buildCards(
      [
        rec({ threadId: 'a', status: 'success', lastSignalAt: 9 }),
        rec({ threadId: 'b', status: 'suspended', waitingOn: 'approval', lastSignalAt: 1 }),
        rec({ threadId: 'c', status: 'running', lastSignalAt: 9 }),
      ],
      [
        {
          id: 'q',
          title: 'Queued one',
          archived: false,
          createdAt: '',
          updatedAt: '',
          status: 'queued',
        },
      ],
      10,
      true,
    );
    expect(cards.map((c) => c.threadId)).toEqual(['b', 'c', 'q', 'a']);
    expect(cards[2]?.status).toBe('queued');
  });

  it('announces only Waiting on you, Failed and No signal, several as one message', () => {
    const before = buildCards([rec({ threadId: 'a', status: 'running' })], [], 0, true);
    const after = buildCards(
      [
        rec({ threadId: 'a', status: 'suspended' }),
        rec({ threadId: 'b', status: 'failed' }),
        rec({ threadId: 'c', status: 'success' }),
      ],
      [],
      0,
      true,
    );
    expect(announcementFor(before, after)).toBe(
      'Chat, Untitled chat: Waiting on you. Chat, Untitled chat: Failed',
    );
    expect(announcementFor(after, after)).toBe('');
  });
});

describe('truth audit (mastra-chat-kit-0z6.6)', () => {
  const thread = (over: { id: string; status: 'working' | 'stopped' | 'queued' }) => ({
    title: over.id,
    archived: false,
    createdAt: '',
    updatedAt: '',
    ...over,
  });

  it('a cut connection shows No signal on every card, never the last status it heard', () => {
    const records = [
      rec({ threadId: 'run', status: 'running', lastSignalAt: 0 }),
      rec({ threadId: 'wait', status: 'suspended', waitingOn: 'approval', lastSignalAt: 0 }),
      rec({ threadId: 'done', status: 'success', lastSignalAt: 0 }),
    ];
    const cut = buildCards(records, [thread({ id: 'q', status: 'queued' })], 1, false);
    expect(cut.map((c) => c.status)).toEqual(['no-signal', 'no-signal', 'no-signal', 'no-signal']);
    // A new snapshot after reconnecting gives the true statuses back.
    const back = buildCards(records, [], 1, true);
    expect(back.map((c) => c.status).sort()).toEqual(['done', 'needs-you', 'working']);
  });

  it('a command that goes silent stays Working until the tool limit, then Gone quiet, never Done', () => {
    const silent = rec({
      threadId: 's',
      status: 'running',
      tool: 'execute_command',
      lastSignalAt: 0,
    });
    expect(cardStatus(silent, DEFAULT_QUIET_TOOL_MS - 1, true)).toBe('working');
    expect(cardStatus(silent, DEFAULT_QUIET_TOOL_MS + 1, true)).toBe('quiet');
    const thinking = rec({ threadId: 't', status: 'running', lastSignalAt: 0 });
    expect(cardStatus(thinking, DEFAULT_QUIET_MS + 1, true)).toBe('quiet');
  });

  it('after a server restart a work thread still shows, with the status it stores', () => {
    // The new process has no live records yet; the server marked the dead run stopped.
    const cards = buildCards([], [thread({ id: 'w', status: 'stopped' })], 1, true);
    expect(cards).toMatchObject([{ threadId: 'w', status: 'stopped', work: true }]);
    // A live record, once it arrives, wins over the stored status.
    const live = buildCards(
      [rec({ threadId: 'w', status: 'running', lastSignalAt: 1 })],
      [thread({ id: 'w', status: 'stopped' })],
      1,
      true,
    );
    expect(live[0]?.status).toBe('working');
  });
});

describe('paused (goals and schedules)', () => {
  const goal = (status: 'active' | 'paused' | 'done') => ({
    objective: 'Ship the pricing page',
    status,
    runsUsed: 10,
    maxRuns: 10,
  });
  const schedule = (status: 'active' | 'paused', threadId = 'a') => ({
    id: `s-${status}`,
    status,
    prompt: 'Daily sales report',
    cron: '0 8 * * 1-5',
    threadId,
  });

  it('shows an idle agent with a paused goal as Paused, with what is on hold', () => {
    const [card] = buildCards(
      [rec({ threadId: 'a', status: 'success', goal: goal('paused') })],
      [],
      1,
      true,
    );
    expect(card).toMatchObject({
      status: 'paused',
      paused: { kind: 'goal', objective: 'Ship the pricing page', runsUsed: 10, maxRuns: 10 },
    });
  });

  it('shows Paused for schedules only when every schedule of the thread is paused', () => {
    const r = [rec({ threadId: 'a', status: 'success' })];
    expect(buildCards(r, [], 1, true, {}, [schedule('paused')])[0]?.paused).toMatchObject({
      kind: 'schedule',
      scheduleId: 's-paused',
      name: 'Daily sales report',
    });
    expect(
      buildCards(r, [], 1, true, {}, [schedule('paused'), schedule('active')])[0]?.status,
    ).toBe('done');
    // Another thread's schedule changes nothing here.
    expect(buildCards(r, [], 1, true, {}, [schedule('paused', 'b')])[0]?.status).toBe('done');
  });

  it('never shows a running, waiting or failed agent as Paused', () => {
    for (const status of ['running', 'suspended', 'failed'] as const) {
      const [card] = buildCards(
        [rec({ threadId: 'a', status, goal: goal('paused'), lastSignalAt: 1 })],
        [],
        1,
        true,
        {},
        [schedule('paused')],
      );
      expect(card?.status).not.toBe('paused');
    }
  });

  it('sorts Paused after working agents and before finished ones', () => {
    const cards = buildCards(
      [
        rec({ threadId: 'done', status: 'success', lastSignalAt: 9 }),
        rec({ threadId: 'held', status: 'success', goal: goal('paused'), lastSignalAt: 1 }),
        rec({ threadId: 'run', status: 'running', lastSignalAt: 1 }),
      ],
      [],
      1,
      true,
    );
    expect(cards.map((c) => c.threadId)).toEqual(['run', 'held', 'done']);
  });
});

describe('tool marks', () => {
  it('draws built-in tools, known platforms and the wrench for anything else', () => {
    expect(toolMark('firecrawl_search')).toMatchObject({ kind: 'icon', icon: 'globe' });
    expect(toolMark('knowledge_activity')).toMatchObject({ kind: 'icon', icon: 'brain' });
    expect(toolMark('browser_click')).toMatchObject({ kind: 'icon', icon: 'cursor' });
    expect(toolMark('GITHUB_CREATE_ISSUE')).toEqual({
      kind: 'logo',
      slug: 'github',
      label: 'Create issue',
    });
    // An unknown platform never asks the logo host (which answers a gray placeholder).
    expect(toolMark('acmecrm_add_lead')).toMatchObject({ kind: 'icon', icon: 'wrench' });
    expect(toolMark(undefined)).toMatchObject({ kind: 'icon', icon: 'wrench' });
  });
});

describe('<AgentMonitor>', () => {
  it('shows the feed, approves and stops from the cards, and opens the thread', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const api = fakeController({
      threads: [
        { id: 't1', title: 'Grant draft' },
        {
          id: 't2',
          title: 'Site audit',
          parentThreadId: 't1',
          agent: { id: 'writer', name: 'Writer' },
        },
      ],
    });
    render(<AgentMonitor />);
    const source = FakeEventSource.last as FakeEventSource;
    expect(source.url).toBe('/api/agent-controller/monitor');

    await act(async () => {
      source.emit('snapshot', {
        records: [
          rec({
            threadId: 't1',
            status: 'running',
            tool: 'firecrawl_search',
            lastSignalAt: Date.now(),
            since: Date.now(),
          }),
          rec({
            threadId: 't2',
            sessionId: 'me::work:t2',
            status: 'suspended',
            waitingOn: 'approval',
            tool: 'mastra_workspace_write_file',
            toolCallId: 'call-1',
            since: Date.now(),
            lastSignalAt: Date.now() - 1000,
          }),
        ],
      });
    });

    const cards = await screen.findAllByRole('listitem');
    // Waiting first.
    expect(within(cards[0] as HTMLElement).getByText('Writer')).toBeInTheDocument();
    expect(
      within(cards[0] as HTMLElement).getByRole('img', { name: 'Waiting on you' }),
    ).toBeInTheDocument();
    expect(screen.getByText('· Searching the web')).toBeInTheDocument();

    // Every button names its agent.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Approve, Writer' }));
    });
    expect(api.sent('me::work:t2/tool-approval')[0]?.body).toMatchObject({
      toolCallId: 'call-1',
      approved: true,
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop, Grant draft' }));
    });
    expect(api.calls.some((c) => c.url === 'me/abort')).toBe(true);
    expect(screen.getByRole('link', { name: 'Open, Writer' })).toHaveAttribute(
      'href',
      '/#thread=t2',
    );

    // A failure is announced without moving focus.
    await act(async () => {
      source.emit(
        'status',
        rec({
          threadId: 't1',
          status: 'failed',
          reason: 'Out of credits.',
          since: Date.now(),
          lastSignalAt: Date.now(),
        }),
      );
    });
    expect(screen.getByRole('status')).toHaveTextContent('Chat, Grant draft: Failed');
    expect(screen.getByText('Out of credits.')).toBeInTheDocument();
  });

  it('missed heartbeats show No signal without an error, and a new connection recovers', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    fakeController({ threads: [{ id: 't1', title: 'Grant draft' }] });
    render(<AgentMonitor />);
    const first = FakeEventSource.last as FakeEventSource;
    const snapshot = {
      heartbeatMs: 1_000,
      records: ['t1', 't2'].map((threadId) => rec({ threadId, status: 'success' })),
    };
    await act(async () => first.emit('snapshot', snapshot));
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
        first.emit('heartbeat', {});
      });
    }
    expect(screen.getAllByRole('img', { name: 'Done' })).toHaveLength(2);
    // The stream goes silent: no error event, no close.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(screen.getAllByRole('img', { name: 'No signal' })).toHaveLength(2);
    expect(first.closed).toBe(true);
    const second = FakeEventSource.last as FakeEventSource;
    expect(second).not.toBe(first);
    await act(async () => second.emit('snapshot', snapshot));
    expect(screen.getAllByRole('img', { name: 'Done' })).toHaveLength(2);
  });

  it('Pause motion stops the working line and statuses keep updating', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    fakeController({ threads: [{ id: 't1', title: 'Grant draft' }] });
    const { container } = render(<AgentMonitor />);
    const source = FakeEventSource.last as FakeEventSource;
    await act(async () => {
      source.emit('snapshot', {
        records: [
          rec({ threadId: 't1', status: 'running', since: Date.now(), lastSignalAt: Date.now() }),
        ],
      });
    });
    expect(container.querySelector('[data-moving] .aa-line')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pause motion' }));
    expect(container.querySelector('.aa-line')).not.toBeNull();
    expect(container.querySelector('[data-moving]')).toBeNull();
    await act(async () => {
      source.emit(
        'status',
        rec({ threadId: 't1', status: 'success', since: Date.now(), lastSignalAt: Date.now() }),
      );
    });
    expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument();
  });
});
