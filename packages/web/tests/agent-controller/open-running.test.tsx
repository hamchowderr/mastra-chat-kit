import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentControllerChat } from '@/lib/agent-controller/use-agent-controller-chat';
import { fakeController } from './fake-controller';

// Opening a conversation loads its history, then listens. What the agents say in between is
// on neither, so the view reads the conversation again once its stream is open.

afterEach(() => {
  vi.unstubAllGlobals();
});

const said = (id: string, role: string, text: string) => ({
  id,
  role,
  parts: [{ type: 'text', text }],
});
const members = [
  { id: 'writer', name: 'Writer', modeId: 'as-writer' },
  { id: 'review', name: 'Reviewer', modeId: 'as-review' },
];
const ask = said('m1', 'user', '@Writer @Reviewer Name it.');
const writer = said('m2', 'assistant', 'Spring Bloom.');
const reviewer = said('m3', 'assistant', 'Keep it.');

type Setup = Required<Pick<Parameters<typeof fakeController>[0] & object, 'messages' | 'pending'>>;

/** Opens t1, applying `between` after its history loaded and before its stream opens. */
async function open(first: Setup, between: (s: Setup) => void, live: Array<{ type: string }> = []) {
  fakeController({
    ...first,
    onStream: () => {
      between(first);
      return live;
    },
  });
  const { result } = renderHook(() => useAgentControllerChat());
  await act(async () => {
    await result.current.openThread('t1');
  });
  return result;
}

const ids = (r: { current: ReturnType<typeof useAgentControllerChat> }) =>
  r.current.transcript.messages.map((m) => m.id);

describe('opening a conversation while agents reply', () => {
  it("shows a group's replies made before the stream opened, and stops showing work", async () => {
    const result = await open(
      {
        messages: { t1: [ask] },
        pending: { t1: { work: true, running: true, events: [], members } },
      },
      (s) => {
        s.messages.t1 = [ask, writer, reviewer];
        s.pending.t1 = {
          work: true,
          running: false,
          events: [],
          members,
          speakers: { m2: 'writer', m3: 'review' },
        };
      },
    );
    expect(ids(result)).toEqual(['m1', 'm2', 'm3']);
    expect(result.current.transcript.speakers).toEqual({ m2: 'writer', m3: 'review' });
    expect(result.current.status).toBe('ready');
  });

  it('does the same for a work thread with one agent', async () => {
    const result = await open(
      { messages: { t1: [ask] }, pending: { t1: { work: true, running: true, events: [] } } },
      (s) => {
        s.messages.t1 = [ask, writer];
        s.pending.t1 = { work: true, running: false, events: [] };
      },
    );
    expect(ids(result)).toEqual(['m1', 'm2']);
    expect(result.current.status).toBe('ready');
  });

  it('shows a question asked before the stream opened', async () => {
    const result = await open(
      { messages: { t1: [ask] }, pending: { t1: { work: true, running: true, events: [] } } },
      (s) => {
        s.pending.t1 = {
          work: true,
          running: true,
          events: [
            { type: 'tool_approval_required', toolCallId: 'c1', toolName: 'getWeather', args: {} },
          ],
        };
      },
    );
    expect(result.current.transcript.pendingApprovals).toHaveLength(1);
    expect(result.current.status).toBe('streaming');
  });

  it('shows a reply once when it comes both live and from the store', async () => {
    const result = await open(
      {
        messages: { t1: [ask] },
        pending: { t1: { work: true, running: true, events: [], members } },
      },
      (s) => {
        s.messages.t1 = [ask, writer, reviewer];
      },
      [
        {
          type: 'message_start',
          message: { id: 'm3', role: 'assistant', content: [{ type: 'text', text: 'Keep it.' }] },
        } as { type: string },
        { type: 'agent_end' },
      ],
    );
    await waitFor(() => expect(result.current.status).toBe('ready'));
    await waitFor(() => expect(ids(result)).toEqual(['m1', 'm2', 'm3']));
  });

  it('fills in a message that began before the view joined, once its run ends', async () => {
    const messages = { t1: [ask] };
    const pending = { t1: { work: true, running: true, events: [] } };
    const api = fakeController({ messages, pending });
    const { result } = renderHook(() => useAgentControllerChat());
    await act(async () => {
      await result.current.openThread('t1');
    });
    messages.t1 = [ask, writer];
    api.play('me::work:t1', [
      { type: 'message_update', id: 'm2', event: { type: 'text-delta', delta: ' Bloom.' } },
      { type: 'agent_end' },
    ]);
    await waitFor(() => expect(ids(result)).toEqual(['m1', 'm2']));
    expect(result.current.status).toBe('ready');
  });
});
