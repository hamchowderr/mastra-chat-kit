import { describe, expect, it } from 'vitest';
import {
  countsOf,
  lineUp,
  partsOf,
  type StoryAgent,
  stepsOf,
  storyAgents,
} from '@/lib/agent-controller/agent-stories';
import type { MonitorCard, MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';

// The row and the parts of the Agents page's stories (bead mastra-chat-kit-m7r.19).

const card = (agentId: string, status: MonitorStatus, over: Partial<MonitorCard> = {}) => ({
  threadId: `${agentId}-${status}`,
  title: `${agentId} ${status}`,
  agentName: agentId === 'chat' ? 'Chat' : agentId.toUpperCase(),
  agentId,
  work: agentId !== 'chat',
  status,
  since: 100,
  ...over,
});
const ringsOf = (agents: StoryAgent[]) => Object.fromEntries(agents.map((a) => [a.id, a.ring]));
const steps = (agent: StoryAgent | undefined, open?: string, seen = {}) =>
  stepsOf(agent as StoryAgent, { seen, reads: false, open });

describe('the row', () => {
  it('has every agent once, with the ring of its most urgent conversation', () => {
    const agents = storyAgents(
      [
        card('a', 'needs-you'),
        card('a', 'working'),
        card('b', 'failed'),
        card('c', 'working', { helper: 'f' }),
        card('d', 'done'),
        card('e', 'stopped'),
      ],
      [
        { id: 'a', name: 'A' },
        { id: 'f', name: 'F' },
        { id: 'g', name: 'G' },
      ],
      {},
    );
    expect(ringsOf(agents)).toEqual({
      chat: 'none',
      a: 'waiting',
      f: 'working',
      g: 'none',
      b: 'failed',
      c: 'working',
      d: 'new',
      e: 'none',
    });
    expect(countsOf(agents)).toEqual({ waiting: 1, failed: 1, working: 2 });
  });

  it('no longer calls a result new, or a failure a failure, once it was opened', () => {
    const cards = [card('b', 'failed'), card('d', 'done')];
    const agents = storyAgents(cards, [], { 'b-failed': 200, 'd-done': 200 });
    expect(ringsOf(agents)).toEqual({ chat: 'none', b: 'none', d: 'none' });
  });

  it('is ordered once, and after that only moves an agent that starts waiting or fails', () => {
    const row = (states: Record<string, MonitorStatus>) =>
      storyAgents(
        Object.entries(states).map(([id, status]) => card(id, status)),
        [],
        {},
      );
    const first = lineUp(
      undefined,
      row({ a: 'stopped', b: 'working', c: 'failed', d: 'needs-you', e: 'stopped' }),
    );
    expect(first.ids).toEqual(['d', 'c', 'b', 'chat', 'a', 'e']);
    // b ends, d is answered: nobody moves.
    const second = lineUp(
      first,
      row({ a: 'working', b: 'stopped', c: 'failed', d: 'working', e: 'stopped' }),
    );
    expect(second.ids).toEqual(first.ids);
    // e starts waiting and goes to the front; a fails and stands behind what waits or failed.
    const third = lineUp(
      second,
      row({ a: 'failed', b: 'stopped', c: 'failed', d: 'working', e: 'needs-you' }),
    );
    expect(third.ids).toEqual(['e', 'd', 'c', 'a', 'b', 'chat']);
    // A new agent goes to the end, and one that is gone leaves.
    const fourth = lineUp(third, row({ a: 'failed', b: 'stopped', c: 'failed', z: 'working' }));
    expect(fourth.ids).toEqual(['c', 'a', 'b', 'chat', 'z']);
  });
});

describe('a story', () => {
  const agent = (cards: MonitorCard[]) =>
    storyAgents(cards, [], {}).find((a) => a.id === 'a') as StoryAgent;

  it('has at most four parts, each with a name, and only those with content', () => {
    const full = agent([
      card('a', 'needs-you', { threadId: 'w2', since: 2 }),
      card('a', 'needs-you', { threadId: 'w1', since: 1 }),
      card('a', 'failed'),
      card('a', 'working'),
      card('a', 'paused'),
      card('a', 'done'),
    ]);
    const all = stepsOf(full, { seen: {}, reads: true });
    // The one that waits longest comes first.
    expect(all.map((s) => s.id)).toEqual([
      'thread:w1',
      'thread:w2',
      'thread:a-failed',
      'thread:a-working',
      'thread:a-paused',
      'earlier',
      'knowledge',
    ]);
    expect(partsOf(all, all[1])).toEqual([
      { part: 'needs-you', name: 'Needs you', first: 'thread:w1', count: 3, at: 1 },
      { part: 'now', name: 'Now', first: 'thread:a-working', count: 2 },
      { part: 'earlier', name: 'Earlier', first: 'earlier', count: 1 },
      { part: 'knowledge', name: 'Knowledge', first: 'knowledge', count: 1 },
    ]);
    // The part says what the open step is.
    expect(partsOf(all, all[2])[0]).toMatchObject({ name: 'Failed', at: 2 });
    expect(steps(agent([card('a', 'done')])).map((s) => s.name)).toEqual(['Earlier']);
    expect(steps(storyAgents([], [], {})[0])).toEqual([]);
  });

  it('keeps the open conversation when it ends, and lists it under Earlier after that', () => {
    const ended = agent([card('a', 'done')]);
    expect(steps(ended, 'thread:a-done').map((s) => [s.id, s.name])).toEqual([
      ['thread:a-done', 'Done'],
    ]);
    expect(steps(ended).map((s) => s.id)).toEqual(['earlier']);
    // An open failure stays Failed, also once it was opened in its conversation.
    const failed = agent([card('a', 'failed')]);
    const seen = { 'a-failed': 200 };
    expect(steps(failed, 'thread:a-failed', seen).map((s) => s.name)).toEqual(['Failed']);
    expect(steps(failed, undefined, seen).map((s) => s.name)).toEqual(['Earlier']);
  });

  it('shows a helper the conversation it helps in', () => {
    const helper = storyAgents(
      [card('chat', 'working', { helper: 'a' })],
      [{ id: 'a', name: 'A' }],
      {},
    ).find((a) => a.id === 'a');
    expect(steps(helper).map((s) => [s.name, s.card?.agentName])).toEqual([['Now', 'Chat']]);
  });
});
