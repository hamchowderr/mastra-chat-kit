import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectChat } from '@/components/chat-project/project-chat';
import { TooltipProvider } from '@/components/ui/tooltip';
import { fakeController } from './fake-controller';

/**
 * Stop: while an answer streams, the send button becomes Stop, and pressing it asks the
 * server to abort the run and stops listening.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Stop', () => {
  it('stops the answer streaming now, without an error', async () => {
    // The run starts and never ends on its own.
    const api = fakeController({ stream: [{ type: 'agent_start' }] });
    render(
      <TooltipProvider>
        <ProjectChat />
      </TooltipProvider>,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Clean up my contacts' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));

    await waitFor(() => expect(api.sent('me/abort')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
    expect(screen.queryByText(/aborted/i)).toBeNull();
  });
});
