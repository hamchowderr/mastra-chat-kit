import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentControllerChat } from '@/lib/agent-controller/use-agent-controller-chat';
import { fakeController } from './fake-controller';

/**
 * The engine's `approve`: it names the gate it answers, and a decision the server didn't take is an error only when
 * this client never answered that gate. A repeat answer to a gate it already resolved
 * (the second click of a double click) is not news to the user.
 */

// What Mastra's built-in tool-approval route answers when no gate takes the decision.
const gone = () => Response.json({ ok: false, reason: 'not_pending' });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAgentControllerChat approve', () => {
  it('is quiet about a refusal for a gate it already answered', async () => {
    let answered = false;
    const api = fakeController({
      approve: () => {
        if (answered) return gone();
        answered = true;
        return Response.json({ ok: true });
      },
    });
    const { result } = renderHook(() => useAgentControllerChat());

    let first = false;
    let second = true;
    await act(async () => {
      first = await result.current.approve('approve', 'c1');
    });
    await act(async () => {
      second = await result.current.approve('approve', 'c1');
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(result.current.transcript.error).toBeNull();
    expect(api.sent('me/tool-approval').map((c) => c.body)).toMatchObject([
      { toolCallId: 'c1', approved: true },
      { toolCallId: 'c1', approved: true },
    ]);
  });

  it('reports a refusal for a gate it never answered', async () => {
    fakeController({ approve: gone });
    const { result } = renderHook(() => useAgentControllerChat());

    await act(async () => {
      await result.current.approve('decline', 'c9');
    });

    expect(result.current.transcript.error).toBe(
      'That approval is no longer waiting for an answer.',
    );
  });

  it('sends nothing when there is no gate to answer', async () => {
    const api = fakeController();
    const { result } = renderHook(() => useAgentControllerChat());

    let sent = true;
    await act(async () => {
      sent = await result.current.approve('approve');
    });

    expect(sent).toBe(false);
    expect(api.sent('me/tool-approval')).toHaveLength(0);
  });
});
