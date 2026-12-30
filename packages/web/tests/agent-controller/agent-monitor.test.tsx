import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentMonitor } from '@/components/monitor/agent-monitor';
import { toolMark } from '@/lib/agent-controller/tool-marks';
import {
  type AgentStatusRecord,
  announcementFor,
  buildCards,
  cardStatus,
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

describe('tool marks', () => {
  it('draws built-in tools, known platforms and the wrench for anything else', () => {
    expect(toolMark('firecrawl_search')).toMatchObject({ kind: 'icon', icon: 'globe' });
    expect(toolMark('knowledge_activity')).toMatchObject({ kind: 'icon', icon: 'brain' });
    expect(toolMark('browser_click')).toMatchObject({ kind: 'icon', icon: 'browser' });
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
    expect(screen.getByText('Searching the web')).toBeInTheDocument();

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
    expect(container.querySelector('.motion-safe\\:animate-spin')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pause motion' }));
    expect(container.querySelector('.motion-safe\\:animate-spin')).toBeNull();
    await act(async () => {
      source.emit(
        'status',
        rec({ threadId: 't1', status: 'success', since: Date.now(), lastSignalAt: Date.now() }),
      );
    });
    expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument();
  });
});
