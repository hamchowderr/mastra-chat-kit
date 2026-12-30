import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchKnowledge } from '@/components/chat/workbench-knowledge';

// The Knowledge tab searches /api/agent-controller/knowledge/search as the signed-in user
// (Mastra's Knowledge.searchPages on the server) and lists the pages it finds.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function type(q: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search Knowledge' }), {
    target: { value: q },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

describe('WorkbenchKnowledge', () => {
  it('lists the hits, marking the user’s own', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string) =>
      Response.json({
        hits: [
          {
            pageId: 'p1',
            name: 'Deploying',
            excerpt: 'Deploy to Vercel.',
            own: false,
            note: false,
          },
          { pageId: 'p2', name: 'My notes', excerpt: 'Deploy on Fridays.', own: true, note: true },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<WorkbenchKnowledge />);
    expect(screen.getByText(/Find what the agent knows/)).toBeInTheDocument();
    await type('deploy');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/api/agent-controller/knowledge/search?q=deploy',
    );
    expect(screen.getByText('Deploying')).toBeInTheDocument();
    expect(screen.getByText('Deploy on Fridays.')).toBeInTheDocument();
    expect(screen.getAllByText('Yours')).toHaveLength(1);
  });

  it('says so when nothing matches, and when the server has no Knowledge', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ hits: [] })),
    );
    render(<WorkbenchKnowledge />);
    await type('zebra');
    expect(screen.getByText(/Nothing in Knowledge matches/)).toBeInTheDocument();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    await type('zebras');
    expect(screen.getByText(/Knowledge is turned off/)).toBeInTheDocument();
  });
});
