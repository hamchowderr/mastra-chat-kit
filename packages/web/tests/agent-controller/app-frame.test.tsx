import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentsPage } from '@/components/app/agents-page';
import { AppFrame } from '@/components/app/app-frame';
import { AgentMonitor } from '@/components/monitor/agent-monitor';
import { TooltipProvider } from '@/components/ui/tooltip';
import { fakeController } from './fake-controller';
import { fakeFeeds } from './map-harness';

// The Agents and Knowledge pages in the chat's own frame (bead mastra-chat-kit-m7r.18).

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

beforeEach(() => {
  push.mockClear();
  fakeFeeds();
  fakeController({ threads: [{ id: 't1', title: 'Grant draft' }] });
});
afterEach(() => vi.unstubAllGlobals());

const openPage = (current: 'agents' | 'knowledge') =>
  render(
    <TooltipProvider>
      <AppFrame current={current}>
        <AgentsPage />
      </AppFrame>
    </TooltipProvider>,
  );

describe('AppFrame', () => {
  it.each([
    ['agents', 'Agents'],
    ['knowledge', 'Knowledge'],
  ] as const)('marks the open page in the side list: %s', (current, name) => {
    openPage(current);
    const marked = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(marked.map((link) => link.textContent)).toEqual([name]);
  });

  it('starts a chat and opens a conversation in one click', async () => {
    openPage('agents');
    fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));
    expect(push).toHaveBeenLastCalledWith('/');
    fireEvent.click(await screen.findByRole('button', { name: /^Grant draft/ }));
    expect(push).toHaveBeenLastCalledWith('/#thread=t1');
  });
});

describe('AgentMonitor on its own', () => {
  it('keeps its name and needs no frame', () => {
    render(<AgentMonitor />);
    expect(screen.getByRole('heading', { level: 1, name: 'Agents' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Agents' })).toBeNull();
  });
});
