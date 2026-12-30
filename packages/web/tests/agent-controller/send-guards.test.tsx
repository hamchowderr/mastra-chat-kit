import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinimalChat } from '@/components/chat-minimal/minimal-chat';
import { ChatPanel } from '@/components/chat-panel/chat-panel';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAgentControllerChat } from '@/lib/agent-controller/use-agent-controller-chat';
import { fakeController } from './fake-controller';

/**
 * Sending safely: every skin can stop an answer, a message still uploading can't be
 * sent twice, and a question the user ignored doesn't outlive their next message.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const type = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: /message/i }), {
    target: { value: text },
  });

describe('Stop in every skin', () => {
  it('the panel aborts the run from its Stop button', async () => {
    const api = fakeController({ stream: [{ type: 'agent_start' }] });
    render(
      <TooltipProvider>
        <ChatPanel />
      </TooltipProvider>,
    );
    type('Clean up my contacts');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.sent('me/abort')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
  });

  it('the minimal skin turns Send into Stop while it answers', async () => {
    const api = fakeController({ stream: [{ type: 'agent_start' }] });
    render(
      <TooltipProvider>
        <MinimalChat />
      </TooltipProvider>,
    );
    type('Clean up my contacts');
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(api.sent('me/abort')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'Send' })).toBeInTheDocument();
  });
});

describe('a message still uploading', () => {
  it('is sent once, however often send is called meanwhile', async () => {
    let release: (r: Response) => void = () => undefined;
    const api = fakeController({
      send: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    const { result } = renderHook(() => useAgentControllerChat());
    let first: Promise<boolean> | undefined;
    let second: boolean | undefined;
    await act(async () => {
      first = result.current.sendMessage('Here are the photos');
      await waitFor(() => expect(api.sent('me/messages')).toHaveLength(1));
      second = await result.current.sendMessage('Here are the photos');
    });
    expect(second).toBe(false);
    await act(async () => {
      release(Response.json({ ok: true }));
      expect(await first).toBe(true);
    });
    expect(api.sent('me/messages')).toHaveLength(1);
  });
});

describe('an unanswered question', () => {
  it('is aborted and cleared when the user sends something else', async () => {
    const api = fakeController({
      stream: (n) =>
        n === 0
          ? [
              {
                type: 'tool_suspended',
                toolCallId: 'q1',
                toolName: 'ask_user',
                suspendPayload: { question: 'Which city?' },
              },
              { type: 'agent_end' },
            ]
          : [{ type: 'agent_end' }],
    });
    render(
      <TooltipProvider>
        <ChatPanel />
      </TooltipProvider>,
    );
    type('Weather please');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Which city?')).toBeInTheDocument();
    await screen.findByRole('button', { name: 'Submit' });

    type('Never mind, what time is it?');
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(api.sent('me/messages')).toHaveLength(2));
    expect(api.sent('me/abort')).toHaveLength(1);
    const order = api.calls.map((c) => c.url).filter((u) => /me\/(abort|messages)/.test(u));
    expect(order).toEqual(['me/messages', 'me/abort', 'me/messages']);
    await waitFor(() => expect(screen.queryByText('Which city?')).toBeNull());
  });
});

describe('a refused answer', () => {
  it('keeps the question open with the reason, so it can be answered again', async () => {
    const api = fakeController({
      stream: [
        {
          type: 'tool_suspended',
          toolCallId: 'q1',
          toolName: 'ask_user',
          suspendPayload: { question: 'Which city?' },
        },
        { type: 'agent_end' },
      ],
      suspension: () => Response.json({ error: 'Your trial has ended.' }, { status: 402 }),
    });
    const { result } = renderHook(() => useAgentControllerChat());
    await act(async () => {
      await result.current.sendMessage('Weather please');
    });
    await waitFor(() => expect(result.current.transcript.pendingSuspension?.toolCallId).toBe('q1'));

    await act(async () => {
      await result.current.answerQuestion('Oslo');
    });
    expect(api.sent('me/tool-suspension')).toHaveLength(1);
    expect(result.current.transcript.pendingSuspension?.toolCallId).toBe('q1');
    expect(result.current.transcript.error).toBe('Your trial has ended.');
  });
});
