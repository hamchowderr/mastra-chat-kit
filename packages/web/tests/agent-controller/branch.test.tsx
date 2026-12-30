import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAgentControllerChat } from '@/lib/agent-controller/use-agent-controller-chat';
import { fakeController } from './fake-controller';

// Branch from a reply: the server branches the conversation at that message (Mastra's
// shared-history branch) and the view opens the branch with the history kept.

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('branchFrom', () => {
  it('branches the open conversation at a message and opens the branch', async () => {
    const api = fakeController({
      messages: {
        t1: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Where in May?' }] },
          { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'Lisbon or Porto.' }] },
          { id: 'm3', role: 'user', parts: [{ type: 'text', text: 'Porto?' }] },
        ],
        't1-branch': [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Where in May?' }] },
          { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'Lisbon or Porto.' }] },
        ],
      },
    });
    const { result } = renderHook(() => useAgentControllerChat());
    await act(async () => {
      await result.current.openThread('t1');
    });
    expect(result.current.transcript.messages).toHaveLength(3);

    let made: string | null = null;
    await act(async () => {
      made = await result.current.branchFrom('m2');
    });
    expect(made).toBe('t1-branch');
    const posted = api.calls.find((c) => c.url === '/api/agent-controller/threads/t1/branch');
    expect(posted?.body).toEqual({ messageId: 'm2' });
    await waitFor(() => expect(result.current.activeThreadId).toBe('t1-branch'));
    expect(result.current.transcript.messages).toHaveLength(2);
  });
});
