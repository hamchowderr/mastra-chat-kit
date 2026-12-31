import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { createKnowledgeMap, type KnowledgeMapConfig } from '../../src/mastra/lib/knowledge-map';
import type { KnowledgeMapUpdate, MapStart } from '../../src/mastra/lib/map-types';
import { createPageOpens, followPageChanges } from '../../src/mastra/lib/page-opens';
import { createTestDatabase, type TestDatabase } from '../helpers/database';

/** The map kept in memory: what it reads again after a change, and what it sends of a large map. */

const ORG = 'org:chat-kit';
let db: TestDatabase;
let knowledge: ReturnType<typeof createChatKnowledge>;
let opens: ReturnType<typeof createPageOpens>;
let stops: (() => void)[];

beforeEach(async () => {
  db = await createTestDatabase();
  knowledge = createChatKnowledge({ storage: db.store() });
  opens = createPageOpens(db.tables());
  stops = [followPageChanges(knowledge, opens)];
});
afterEach(async () => {
  for (const stop of stops) stop();
  await db.remove();
});

const write = async (at: string, body = at, scope = ORG) =>
  (await knowledge.upsertPage({ scope, path: at, name: at, body, author: 'agent:chat' })).page;
const read = (pageId: string, agentId = 'chat', times = 1) =>
  Promise.all(
    [...Array(times)].map(() =>
      opens.record({ pageId, agentId, resourceId: 'me', threadId: 't', at: Date.now() }),
    ),
  );
const source = (over: Partial<KnowledgeMapConfig> = {}) =>
  createKnowledgeMap({
    knowledge,
    orgScope: ORG,
    opens,
    getThread: async () => undefined,
    ...over,
  });

/** An open map: what it was sent, and the map a page would hold from it. */
async function openMap(map: ReturnType<typeof source>, user = 'me') {
  const starts: MapStart[] = [];
  const updates: KnowledgeMapUpdate[] = [];
  const failed = vi.fn();
  const start = (now: MapStart) => {
    starts.push(now);
    // A new start replaces everything before it.
    updates.length = 0;
  };
  stops.push(map.watch(user, { start, update: (u) => updates.push(u), failed }));
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  return { starts, updates, failed };
}

/** What a page holds after a start and its updates. */
function applied({ starts, updates }: { starts: MapStart[]; updates: KnowledgeMapUpdate[] }) {
  const start = starts.at(-1);
  const pages = new Map(start?.pages?.map((p) => [p.id, p]));
  let links = start?.links ?? [];
  for (const update of updates) {
    for (const id of update.removed) pages.delete(id);
    for (const page of update.pages) pages.set(page.id, page);
    const { of, links: now } = update.links ?? { of: [], links: [] };
    links = [...links.filter((l) => !of.includes(l.from)), ...now];
  }
  links = links.filter((l) => pages.has(l.from) && pages.has(l.to));
  return {
    pages: [...pages.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    links: links.map((l) => `${l.from} ${l.to} ${l.kind}`).sort(),
  };
}

describe('an open map', () => {
  it('is the same as one read from the start after every kind of change', async () => {
    await write('a');
    const b = await write('a/b', `To [[${ORG}#c]].`);
    const c = await write('c', `To [[${ORG}#a/b]] and [[${ORG}#later]].`);
    await write('a/b/deep');
    const live = await openMap(source());
    const same = async () => {
      const fresh = await source().map('me');
      await vi.waitFor(() =>
        expect(applied(live)).toEqual(applied({ starts: [fresh], updates: [] })),
      );
    };
    // A page others linked before it was there.
    await write('later');
    await same();
    expect(applied(live).links).toHaveLength(3);
    // The first page under a page makes it a topic; the last one leaving ends that.
    await write('c/under');
    await same();
    await knowledge.removePage({ scope: ORG, path: 'c/under' });
    await same();
    await write('a/b', 'No links now.');
    await same();
    await knowledge.addNote({ scope: ORG, path: 'a', text: `See [[${ORG}#c]].`, author: 'host' });
    await same();
    await read(c.id, 'research', 2);
    await same();
    // Everything under a moved page gets a new path and topic.
    await knowledge.movePage({ scope: ORG, path: 'a/b', parent: 'c' });
    await same();
    expect(applied(live).pages.map((p) => p.path)).toContain('c/b/deep');
    const storage = await knowledge.getStorage();
    const [from, into] = await storage.getPages({ ids: [b.id, c.id], read: 'all' });
    await storage.mergePages({
      sourceId: from?.id ?? '',
      targetId: into?.id ?? '',
      sourceVersion: from?.version ?? 0,
      provenance: { author: 'host' },
    });
    await same();
    // To another of this user's scopes and back, then gone with everything under it.
    await knowledge.movePage({ scope: ORG, path: 'c', toScope: 'resource:me' });
    await same();
    expect(applied(live).pages.filter((p) => p.own)).not.toHaveLength(0);
    await knowledge.movePage({ scope: 'resource:me', path: 'c', toScope: ORG });
    await same();
    await knowledge.removePage({ scope: ORG, path: 'c', withChildren: true, expectedPages: 2 });
    await same();
    expect(live.failed).not.toHaveBeenCalled();
  });

  it('reads only the changed page again, and tells of it at once', async () => {
    const pages = [];
    for (let i = 0; i < 12; i++) pages.push(await write(`t/p${i}`));
    const live = await openMap(source());
    const storage = await knowledge.getStorage();
    const listPages = vi.spyOn(storage, 'listPages');
    const asked = new Set<string>();
    for (const [name, key] of [
      ['getPages', 'ids'],
      ['countNotes', 'pageIds'],
      ['listPageLinks', 'pageIds'],
    ] as const) {
      const real = storage[name].bind(storage) as (input: never) => Promise<never>;
      vi.spyOn(storage, name).mockImplementation(((input: Record<string, string[]>) => {
        for (const id of input[key] ?? []) asked.add(id);
        return real(input as never);
      }) as never);
    }
    const summary = vi.spyOn(opens, 'summary');

    const page = await write('t/p3', 'New text');
    const at = Date.now();
    await vi.waitFor(() => expect(live.updates).toHaveLength(1));
    expect(Date.now() - at).toBeLessThan(500);
    expect(live.updates[0]?.pages.map((p) => p.id)).toEqual([page.id]);
    expect([...asked]).toEqual([page.id]);
    expect(listPages).not.toHaveBeenCalled();
    expect(summary.mock.calls).toEqual([[[page.id]]]);
  });

  it('shows and counts only what the user may read, also after a change', async () => {
    await write('shared');
    const secret = await write('diary', 'mine', 'resource:bob');
    await read(secret.id, 'research', 3);
    const map = source();
    const alice = await openMap(map, 'alice');
    const bob = await openMap(map, 'bob');
    expect(alice.starts[0]?.totals).toMatchObject({ pages: 1, agents: [] });
    expect(bob.starts[0]?.totals).toMatchObject({
      pages: 2,
      agents: [{ id: 'research', pages: 1, count: 3 }],
    });
    await write('diary', 'changed', 'resource:bob');
    await read(secret.id, 'research');
    await write('new', 'x', 'resource:carol');
    await vi.waitFor(() => expect(bob.updates.at(-1)?.totals?.agents[0]?.count).toBe(4));
    expect(alice.updates).toEqual([]);
    expect(JSON.stringify([await map.map('alice'), alice])).not.toContain(secret.id);
    expect(await map.details(secret.id, 'alice')).toBeUndefined();

    // Alice's first page of her own makes her scope, which was not there when she opened.
    const own = await write('hers', 'x', 'resource:alice');
    await vi.waitFor(async () =>
      expect((await map.map('alice')).pages?.find((p) => p.id === own.id)?.own).toBe(true),
    );
  });
});

describe('a large map', () => {
  /** Everything counts as large. */
  const large = () => source({ wholeMapBytes: 0 });

  it('starts with its topics and agents, counted, and no pages', async () => {
    const one = await write('t/one');
    await write('t/two');
    const other = await write('u/other');
    await write('loose');
    await read(one.id, 'chat', 2);
    await read(other.id, 'research', 3);
    await read(one.id, 'research');
    const start = await large().map('me');
    expect(Object.keys(start)).toEqual(['totals']);
    const { pages, topics, agents } = start.totals;
    // `t` and `u` have a page of their own.
    expect(pages).toBe(6);
    const readers = topics.map((t) => [
      t.name,
      t.pages,
      Object.entries(t.readers ?? {}).map(([id, { count }]) => `${id} ${count}`),
    ]);
    expect(readers).toEqual([
      ['t', 3, ['chat 2', 'research 1']],
      ['u', 2, ['research 3']],
      ['', 1, []],
    ]);
    const topicOf = (name: string) => topics.find((t) => t.name === name)?.id;
    expect(agents).toMatchObject([
      { id: 'research', pages: 2, count: 4, topicId: topicOf('u') },
      { id: 'chat', pages: 1, count: 2, topicId: topicOf('t') },
    ]);
  });

  it('gives a topic’s or an agent’s pages, the most read first, a part at a time', async () => {
    const one = await write('t/one', `To [[${ORG}#t/two]] and [[${ORG}#u/other]].`);
    const two = await write('t/two');
    const other = await write('u/other');
    await read(two.id, 'chat', 2);
    await read(one.id, 'research', 1);
    await read(other.id, 'chat');
    const map = large();
    const topicId = (await map.map('me')).totals.topics.find((t) => t.name === 't')?.id ?? '';
    const names = async (query: Parameters<typeof map.pages>[1]) => {
      const { pages, total, links } = await map.pages('me', query);
      return { names: pages.map((p) => p.name), total, links: links.length };
    };
    const all = { offset: 0, limit: 200 };
    // The link to another topic's page is left out: that page is not in the list.
    expect(await names({ topicId, ...all })).toEqual({
      names: ['t/two', 't/one', 't'].map((n) => (n === 't' ? expect.any(String) : n)),
      total: 3,
      links: 1,
    });
    expect(await names({ agentId: 'chat', ...all })).toEqual({
      names: ['t/two', 'u/other'],
      total: 2,
      links: 0,
    });
    expect(await names({ agentId: 'chat', offset: 1, limit: 1 })).toMatchObject({
      names: ['u/other'],
      total: 2,
    });
    // Neither a topic nor an agent: every page, the most read first.
    expect(await names({ offset: 0, limit: 2 })).toEqual({
      names: ['t/two', expect.any(String)],
      total: 5,
      links: expect.any(Number),
    });
    expect(await names({ topicId, agentId: 'chat', ...all })).toMatchObject({ names: ['t/two'] });
    // The card of a page names its linked pages, which the map may not have loaded.
    const details = await map.details(one.id, 'me');
    expect(details?.linksTo.sort()).toEqual([two.id, other.id].sort());
    expect(details?.related.map((p) => p.name).sort()).toEqual(['t/two', 'u/other']);
  });

  it('counts what is in the pages asked for, by topic, agent, group, writer and time', async () => {
    const one = await write('t/one');
    const two = await write('t/two');
    const other = await write('u/other');
    // chat and code read `t` most, research reads `u` most.
    await read(one.id, 'chat', 3);
    await read(two.id, 'code', 2);
    await read(other.id, 'research', 2);
    await read(one.id, 'research');
    const map = large();
    const { topics } = (await map.map('me')).totals;
    const [t = '', u = ''] = ['t', 'u'].map((n) => topics.find((x) => x.name === n)?.id);
    const topic = topics.find((x) => x.id === t);
    expect(topic).toMatchObject({ reads: 6, groups: { [t]: 5, [u]: 1 } });

    const ask = async (query: Omit<Parameters<typeof map.pages>[1], 'offset' | 'limit'>) => {
      const list = await map.pages('me', { offset: 0, limit: 200, ...query });
      return {
        names: list.pages.map((p) => p.name),
        topics: list.topics?.map((x) => `${x.name} ${x.pages} ${x.reads}`),
        agents: list.agents.map((a) => a.id),
      };
    };
    // The pages of an agent, with everyone's reads of them.
    expect(await ask({ agentId: 'research' })).toEqual({
      names: ['u/other', 't/one'],
      topics: expect.arrayContaining(['t 1 4', 'u 1 2']),
      agents: ['research', 'chat'],
    });
    // The largest group reads `t`; the next is the only one after the first.
    expect((await ask({ group: t })).names).toEqual(['t/one', 't/two']);
    expect((await ask({ groupsAfter: 1 })).names.sort()).toEqual(['t/one', 'u/other']);
    // One topic's pages don't repeat the topic.
    expect((await ask({ topicId: t, group: u })).topics).toBeUndefined();
    expect((await ask({ topicId: t, group: u })).names).toEqual(['t/one']);
    expect((await ask({ since: Date.now() + 60_000 })).names).toEqual([]);
    expect((await ask({ since: 1 })).names).toHaveLength(5);
    const byAgents = (await ask({ writtenBy: 'agents' })).names.length;
    const byPeople = (await ask({ writtenBy: 'people' })).names.length;
    expect(byAgents + byPeople).toBe(5);
  });

  it('gives the pages two agents share, and the ones an agent read last first', async () => {
    const [one, two, three] = [await write('one'), await write('two'), await write('three')];
    const at = (pageId: string, agentId: string, time: number) =>
      opens.record({ pageId, agentId, resourceId: 'me', threadId: `t${time}`, at: time });
    await at(one.id, 'chat', 1);
    await at(one.id, 'chat', 2);
    await at(two.id, 'chat', 9);
    await at(two.id, 'code', 1);
    await at(three.id, 'chat', 5);
    const ask = async (query: Partial<Parameters<ReturnType<typeof source>['pages']>[1]>) => {
      const list = await large().pages('me', { offset: 0, limit: 200, ...query });
      return { names: list.pages.map((p) => p.name), one: list.looks.one };
    };
    expect(await ask({ agentId: 'chat' })).toEqual({ names: ['one', 'three', 'two'], one: 2 });
    expect((await ask({ agentId: 'chat', latest: true })).names).toEqual(['two', 'three', 'one']);
    expect(await ask({ agentId: 'chat', withId: 'code' })).toEqual({ names: ['two'], one: 0 });
  });

  it('then sends the changed page and the counts it changed, nothing else', async () => {
    const page = await write('t/one');
    await write('u/other');
    const live = await openMap(large());
    await read(page.id);
    await vi.waitFor(() => expect(live.updates).toHaveLength(1));
    const [update] = live.updates;
    expect(update?.pages.map((p) => p.id)).toEqual([page.id]);
    expect(update?.totals?.topics.map((t) => t.name)).toEqual([expect.stringMatching(/^t$/i)]);
    expect(update?.totals?.agents.map((a) => a.id)).toEqual(['chat']);
    await knowledge.removePage({ scope: ORG, path: 'u/other' });
    await vi.waitFor(() => expect(live.updates.at(-1)?.removed).toHaveLength(1));
    // `u` has nothing under it now, so it is no topic.
    expect(live.updates.at(-1)?.totals?.gone.topics).toHaveLength(1);
  });

  it('loses no link of a page with more than one query answers', async () => {
    const targets = [];
    for (let i = 0; i < 8; i++) targets.push(await write(`p${i}`));
    const hub = await write('hub', `[[${ORG}#p0]] [[${ORG}#p1]]`);
    const storage = await knowledge.getStorage();
    const hidden = await write('diary', 'x', 'resource:bob');
    for (const target of [...targets.slice(1), hidden]) {
      await storage.addNote({
        pageId: hub.id,
        text: 'Noted',
        stampScopeIds: [hub.scopeId],
        mentions: [target.id],
        provenance: { author: 'agent:chat' },
      });
    }
    // Everyone links to `p0`: more than one query can tell of, too.
    for (let i = 1; i < 6; i++) await write(`p${i}`, `[[${ORG}#p0]]`);
    const keys = async (linksPerQuery?: number) => {
      const map = source(linksPerQuery ? { linksPerQuery } : {});
      return applied({ starts: [await map.map('me')], updates: [] }).links;
    };
    const all = await keys();
    expect(all).toHaveLength(2 + 7 + 5);
    expect(await keys(3)).toEqual(all);

    const live = await openMap(source({ linksPerQuery: 3 }));
    await write('p0', 'New text');
    await write('p6', `[[${ORG}#p0]]`);
    const now = await keys();
    expect(now).toHaveLength(all.length + 1);
    await vi.waitFor(() => expect(applied(live).links).toEqual(now));
  });
});
