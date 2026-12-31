import { describe, expect, it } from 'vitest';
import { LOOKS, tableOf } from '@/lib/agent-controller/knowledge-compare';
import { queryOf, type Scope, viewOf } from '@/lib/agent-controller/knowledge-view';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

/**
 * What is counted for the filters and the table (bead mastra-chat-kit-m7r.15). The server's
 * map-scope.test.ts has the same pages and the same numbers, for the maps it counts.
 */

const page = (
  id: string,
  topicId: string,
  reads: Record<string, number>,
  over: Partial<MapPage> = {},
): MapPage => ({
  id,
  name: id,
  topicId,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'agent:chat',
  notes: 0,
  opens: Object.fromEntries(Object.entries(reads).map(([a, last]) => [a, { count: 1, last }])),
  ...over,
});
const PAGES = [
  // Changed at 10: after chat read it and before data did.
  page('a', 'a', { chat: 5, data: 20 }, { updatedAt: 10, updatedBy: 'user:me' }),
  // Changed by chat itself: only code has not read that.
  page('a1', 'a', { chat: 5, data: 20, code: 5 }, { updatedAt: 10 }),
  page('a2', 'a', { chat: 9 }),
  page('b', 'b', { data: 3 }),
  page('b1', 'b', { code: 3, data: 4 }),
  page('b2', 'b', {}),
];
const all = { pages: PAGES, links: [], topics: [] };
const ask = (scope: Scope) => {
  const { pages, looks, total } = viewOf(all, scope, 0);
  expect(pages).toHaveLength(total);
  return { ids: pages.map((p) => p.id).sort(), looks };
};

describe('what was asked for', () => {
  it('has exactly the pages both agents have read', () => {
    expect(ask({ agentId: 'chat', withId: 'data' }).ids).toEqual(['a', 'a1']);
    expect(ask({ agentId: 'code', withId: 'data', topicId: 'b' }).ids).toEqual(['b1']);
  });

  it('counts for each filter the pages it shows, whichever one is on', () => {
    const scopes: Scope[] = [
      {},
      { topicId: 'a' },
      { agentId: 'chat' },
      { agentId: 'data' },
      { agentId: 'chat', withId: 'data' },
      { group: { id: 'g:a', members: ['chat', 'code'], query: { group: 'a' } } },
    ];
    for (const scope of scopes) {
      const { looks } = ask(scope);
      for (const look of LOOKS) {
        const on = ask({ ...scope, look });
        expect(on.ids).toHaveLength(looks?.[look] ?? Number.NaN);
        expect(on.looks).toEqual(looks);
      }
    }
    expect(ask({}).looks).toEqual({ behind: 2, shared: 1, one: 2, nobody: 1 });
  });

  it("calls a page changed only when someone else changed it after the agent's last read", () => {
    expect(ask({ agentId: 'chat', look: 'behind' }).ids).toEqual(['a']);
    expect(ask({ agentId: 'code', look: 'behind' }).ids).toEqual(['a1']);
    expect(ask({ agentId: 'data', look: 'behind' }).ids).toEqual([]);
  });

  it('puts the ones an agent read last first, and asks the server for the same', () => {
    const latest: Scope = { agentId: 'chat', latest: true };
    expect(viewOf(all, latest, 0).pages.map((p) => p.id)).toEqual(['a2', 'a', 'a1']);
    expect(queryOf(latest, 0)).toBe('agent=chat&order=latest');
    expect(queryOf({ agentId: 'a', withId: 'b', look: 'one' }, 0)).toBe('agent=a&with=b&look=one');
  });
});

describe('tableOf', () => {
  it('counts the pages of each topic every column has read, a page once in each', () => {
    const topics = [{ id: 'a', name: 'Area' }];
    const columns = [
      { id: 'data', members: ['data'] },
      { id: 'g:a', members: ['chat', 'code'] },
    ];
    expect(tableOf(PAGES, topics, columns)).toEqual([
      { topicId: 'a', name: 'Area', pages: 3, by: { data: 2, 'g:a': 3 } },
      { topicId: 'b', name: '', pages: 3, by: { data: 2, 'g:a': 1 } },
    ]);
  });
});
