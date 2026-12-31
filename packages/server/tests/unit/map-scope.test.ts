import { describe, expect, it } from 'vitest';
import { inScope, type MapScope, tableOf } from '../../src/mastra/lib/map-scope';
import { totalsOf } from '../../src/mastra/lib/map-totals';
import type { MapPage } from '../../src/mastra/lib/map-types';

/**
 * What is counted for the filters and the table. The web app's knowledge-compare.test.ts has the
 * same pages and the same numbers, for a map that it counts itself.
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
const views = new Map(PAGES.map((p) => [p.id, p]));
const readers = totalsOf(views).agents;
const ask = (scope: MapScope) => {
  const { found, looks } = inScope(PAGES, readers, scope);
  return { ids: found.map((p) => p.id), looks };
};

describe('inScope', () => {
  it('has exactly the pages both agents have read', () => {
    expect(ask({ agentId: 'chat', withId: 'data' }).ids).toEqual(['a', 'a1']);
    expect(ask({ agentId: 'code', withId: 'data', topicId: 'b' }).ids).toEqual(['b1']);
  });

  it('counts for each filter the pages it shows, whichever one is on', () => {
    const scopes: MapScope[] = [
      {},
      { topicId: 'a' },
      { agentId: 'chat' },
      { agentId: 'data' },
      { agentId: 'chat', withId: 'data' },
      { group: 'a' },
    ];
    for (const scope of scopes) {
      const { looks } = ask(scope);
      for (const look of ['behind', 'shared', 'one', 'nobody'] as const) {
        const on = ask({ ...scope, look });
        expect(on.ids).toHaveLength(looks[look]);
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
});

describe('tableOf', () => {
  it('counts the pages of each topic every agent has read', () => {
    expect(tableOf(PAGES, views, readers, { agents: ['chat', 'data'] }).rows).toEqual([
      { topicId: 'a', name: 'a', pages: 3, by: { chat: 3, data: 2 } },
      { topicId: 'b', name: 'b', pages: 3, by: { data: 2 } },
    ]);
  });

  it('counts a page once for a group, however many of its agents read it', () => {
    // data in a group of its own, chat and code in the other.
    const main = readers.map((r) => ({ ...r, topicId: r.id === 'data' ? 'b' : 'a' }));
    expect(tableOf(PAGES, views, main, { groups: 2 }).rows.map((r) => r.by)).toEqual([
      { 'g:a': 3, 'g:b': 2 },
      { 'g:a': 1, 'g:b': 2 },
    ]);
    expect(tableOf(PAGES, views, main, { groups: 0 }).rows.map((r) => r.by)).toEqual([
      { 'g:rest': 3 },
      { 'g:rest': 2 },
    ]);
  });
});
