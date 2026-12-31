import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentsPage } from '@/components/app/agents-page';
import type { AgentStatusRecord } from '@/lib/agent-controller/use-agent-monitor';
import { fakeController, type Thread } from './fake-controller';
import { emit, fakeFeeds, page, status } from './map-harness';
import { startOf } from './map-start';

// The Agents page: a row of faces and one open story (bead mastra-chat-kit-m7r.19).

const NAMES = { ghent: 'Roster Ghent', utrecht: 'Roster Utrecht', shop: 'Shop Bruges' };
type Id = keyof typeof NAMES;
const thread = (id: string, agent: Id): Thread => ({
  id,
  title: `Conversation ${id}`,
  agent: { id: agent, name: NAMES[agent] },
});
const THREADS = [thread('g1', 'ghent'), thread('g2', 'ghent'), thread('u1', 'utrecht')];
const asks = (threadId: string, over: Partial<AgentStatusRecord> = {}) =>
  status({
    threadId,
    sessionId: `me::work:${threadId}`,
    status: 'suspended',
    waitingOn: 'approval',
    toolCallId: `call-${threadId}`,
    tool: 'getWeather',
    ask: 'Los Angeles',
    ...over,
  });

let calls: ReturnType<typeof fakeController>;
beforeEach(() => {
  localStorage.clear();
  fakeFeeds();
  calls = fakeController({ threads: [...THREADS, thread('s1', 'shop')] });
});
afterEach(() => vi.unstubAllGlobals());

async function open(records: AgentStatusRecord[]) {
  render(<AgentsPage />);
  // The titles and agents of the conversations come with the list.
  await act(async () => {});
  emit('monitor', 'snapshot', { records, heartbeatMs: 60_000 });
  await screen.findByRole('list', { name: 'Agents' });
}
const faces = () =>
  within(screen.getByRole('list', { name: 'Agents' }))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'));
const story = () => screen.getByRole('region', { name: /, story$/ });
const name = () => within(story()).getByRole('heading', { level: 2 }).textContent;
const parts = () =>
  within(within(story()).getByRole('navigation'))
    .getAllByRole('button')
    .map((b) => b.textContent);
const part = () => story().querySelector('[aria-current=step]')?.textContent;
const press = (label: string | RegExp) =>
  act(async () => {
    fireEvent.click(within(story()).getByRole('button', { name: label }));
  });
/** The line that counts the open part's 6 seconds, when it does. */
const clock = () => story().querySelector('[data-clock]');
// jsdom has no AnimationEvent, so React listens for the event's older name.
const timeUp = () =>
  fireEvent(clock() as Element, new Event('webkitAnimationEnd', { bubbles: true }));

describe('AgentsPage', () => {
  it('opens on the agent that waits, and one click approves', async () => {
    await open([
      status({ threadId: 's1' }),
      asks('g1', { since: Date.now() - 60_000 }),
      asks('u1'),
      status({ threadId: 'g2', status: 'success' }),
    ]);
    expect(faces()).toEqual([
      'Roster Ghent, Waiting on you',
      'Roster Utrecht, Waiting on you',
      'Shop Bruges, Working',
      'Chat, Sleeping',
    ]);
    expect(document.querySelector('[data-counts]')).toHaveTextContent(
      '2 waiting on you, 1 of 4 working',
    );
    expect(name()).toBe('Roster Ghent');
    expect(parts()).toEqual(['Needs you', 'Earlier']);
    // The thing itself, and it waits for the answer.
    expect(within(story()).getByText('Los Angeles')).toBeInTheDocument();
    expect(clock()).toBeNull();

    const approve = within(story()).getByRole('button', { name: 'Approve' });
    approve.focus();
    await press('Approve');
    expect(calls.sent('me::work:g1/tool-approval').at(-1)?.body).toMatchObject({
      toolCallId: 'call-g1',
      approved: true,
    });
    expect(within(story()).getByText('Approved')).toBeInTheDocument();
    // The keyboard goes on from the button that took its place, to the next that waits.
    const next = within(story()).getByRole('button', { name: 'Next: Roster Utrecht' });
    expect(next).toHaveFocus();
    emit('monitor', 'status', status({ threadId: 'g1', status: 'success' }));
    expect(part()).toBe('Done');
    await press('Next: Roster Utrecht');
    expect(name()).toBe('Roster Utrecht');
    await press('Decline');
    expect(calls.sent('me::work:u1/tool-approval').at(-1)?.body).toMatchObject({ approved: false });
  });

  it('asks again when the same conversation needs another answer', async () => {
    await open([asks('g1')]);
    await press('Approve');
    expect(within(story()).queryByRole('button', { name: 'Approve' })).toBeNull();
    emit('monitor', 'status', asks('g1', { toolCallId: 'call-2', ask: 'Boston' }));
    expect(within(story()).getByText('Boston')).toBeInTheDocument();
    expect(within(story()).getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('says why an answer was not taken and leaves the question open', async () => {
    calls = fakeController({
      threads: THREADS,
      approve: () => Response.json({ ok: false, reason: 'aborting' }),
    });
    await open([asks('g1')]);
    await press('Approve');
    expect(screen.getByRole('alert')).toHaveTextContent('The run is stopping');
    expect(within(story()).getByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('stops a run, and opens a question or a result in its conversation', async () => {
    await open([
      status({ threadId: 's1', tool: 'web_search', sessionId: 'me::work:s1' }),
      asks('u1', { waitingOn: 'question', ask: 'Which week?', toolCallId: 'q' }),
      status({ threadId: 'g1', status: 'failed', reason: 'The model gave up.' }),
    ]);
    expect(within(story()).getByText('Which week?')).toBeInTheDocument();
    expect(within(story()).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(story()).getByRole('link', { name: 'Answer in the chat' })).toHaveAttribute(
      'href',
      '/#thread=u1',
    );
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(name()).toBe('Roster Ghent');
    expect(part()).toBe('Failed');
    expect(within(story()).getByText('The model gave up.')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(part()).toBe('Now');
    await press('Stop');
    expect(calls.sent('me::work:s1/abort')).toHaveLength(1);
    expect(within(story()).getByText('Stopped')).toBeInTheDocument();
  });

  it('resumes a goal on hold', async () => {
    await open([
      status({
        threadId: 'g1',
        sessionId: 'me::work:g1',
        status: 'success',
        goal: { objective: 'Fill the roster', status: 'paused', runsUsed: 5, maxRuns: 5 },
      }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Roster Ghent, Paused/ }));
    expect(within(story()).getByText('Fill the roster')).toBeInTheDocument();
    await press('Resume goal');
    expect(calls.sent('me::work:g1/goal').at(-1)?.body).toMatchObject({
      status: 'active',
      maxRuns: 10,
    });
  });

  it('moves on by itself through an agent, and not while motion is paused', async () => {
    await open([
      status({ threadId: 'g1' }),
      status({ threadId: 'g2', status: 'success', since: 5 }),
    ]);
    expect(part()).toBe('Now');
    timeUp();
    expect(part()).toBe('Earlier');
    expect(within(story()).getByRole('link', { name: /Conversation g2/ })).toHaveAttribute(
      'href',
      '/#thread=g2',
    );
    // The last part stays.
    expect(clock()).toBeNull();
    fireEvent.click(within(story()).getByRole('button', { name: 'Now' }));
    expect(clock()).not.toBeNull();
    const pause = screen.getByRole('button', { name: 'Pause motion' });
    fireEvent.click(pause);
    expect(pause).toHaveAttribute('aria-pressed', 'true');
    expect(clock()).toBeNull();
    expect(document.querySelector('[data-moving]')).toBeNull();
  });

  it('finds an agent by name, and the arrow keys go along the row', async () => {
    await open([status({ threadId: 'g1' })]);
    const find = screen.getByRole('searchbox', { name: 'Find an agent' });
    fireEvent.change(find, { target: { value: 'chat' } });
    expect(faces()).toEqual(['Chat, Sleeping']);
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(name()).toBe('Chat');
    expect(within(story()).getByText('Has no conversation yet')).toBeInTheDocument();
    fireEvent.change(find, { target: { value: 'nobody' } });
    expect(screen.getByText('No agent has that name.')).toBeInTheDocument();
    fireEvent.keyDown(find, { key: 'Escape' });

    const chat = screen.getByRole('button', { name: /^Chat, / });
    // One stop for the Tab key, however many agents there are.
    const row = within(screen.getByRole('list', { name: 'Agents' }));
    expect(row.getAllByRole('button').filter((b) => b.tabIndex === 0)).toEqual([chat]);
    chat.focus();
    fireEvent.keyDown(chat, { key: 'Home' });
    expect(row.getByRole('button', { name: /^Roster Ghent/ })).toHaveFocus();
    // Going along the row does not open anything.
    expect(name()).toBe('Chat');
  });

  it('keeps the open story and the focus when another agent starts waiting', async () => {
    await open([status({ threadId: 'g1' }), status({ threadId: 's1' })]);
    expect(name()).toBe('Roster Ghent');
    const shop = screen.getByRole('button', { name: /^Shop Bruges/ });
    shop.focus();
    emit('monitor', 'status', asks('s1'));
    expect(faces()[0]).toBe('Shop Bruges, Waiting on you');
    expect(shop).toHaveFocus();
    expect(name()).toBe('Roster Ghent');
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('Shop Bruges, Conversation s1');
  });

  it('shows what an agent reads most, and only when it reads', async () => {
    await open([status({ threadId: 'g1' })]);
    expect(parts()).toEqual(['Now']);
    emit('knowledge', 'snapshot', {
      ...startOf(
        [
          page('Prices', { opens: { ghent: { count: 3, last: 5 } } }),
          page('Hours', { opens: { shop: { count: 9, last: 5 } } }),
        ],
        [],
      ),
      heartbeatMs: 60_000,
    });
    expect(parts()).toEqual(['Now', 'Knowledge']);
    await press('Knowledge');
    expect(within(story()).getByText('Has read 1 page')).toBeInTheDocument();
    expect(within(story()).getByText('3 reads')).toBeInTheDocument();
    expect(within(story()).getByRole('link', { name: 'See the map' })).toHaveAttribute(
      'href',
      '/knowledge',
    );
  });

  it('keeps the last known story when the connection is lost, and says so', async () => {
    await open([asks('g1')]);
    emit('monitor', 'snapshot', { records: [asks('g1')], heartbeatMs: 60_000 });
    vi.useFakeTimers();
    try {
      emit('monitor', 'heartbeat', {});
      act(() => void vi.advanceTimersByTime(200_000));
    } finally {
      vi.useRealTimers();
    }
    expect(document.querySelector('[data-counts]')).toHaveTextContent(/^Connection lost/);
    expect(part()).toBe('Needs you');
    expect(within(story()).getByText('Last known: Waiting on you')).toBeInTheDocument();
  });
});
