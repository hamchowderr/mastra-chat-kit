import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { createKnowledgeEdits } from '../../src/mastra/lib/knowledge-edits';
import { createKnowledgeMap } from '../../src/mastra/lib/knowledge-map';
import { addTestData, TEST_DATA_SCOPE, testOpens } from '../../src/mastra/lib/knowledge-test-data';
import type { KnowledgeMapUpdate, MapPageDetails, MapStart } from '../../src/mastra/lib/map-types';
import { createPageOpens } from '../../src/mastra/lib/page-opens';
import { createKnowledgeMapRoutes } from '../../src/mastra/routes/knowledge-map';
import { createTestDatabase, type TestDatabase } from '../helpers/database';
import { ctx, find } from '../helpers/route-harness';

/**
 * The knowledge map's routes over real Knowledge pages in a database of its own: what each user
 * sees, one page's details, and the live feed.
 */

const ORG = 'org:chat-kit';
/** Every conversation, by its owner. */
const THREADS: Record<string, { owner: string; title: string }> = {
  't-alice': { owner: 'alice', title: 'Returns' },
  't-bob': { owner: 'bob', title: 'Secret plans' },
};

let db: TestDatabase;
let knowledge: ReturnType<typeof createChatKnowledge>;
let opens: ReturnType<typeof createPageOpens>;

beforeEach(async () => {
  db = await createTestDatabase();
  knowledge = createChatKnowledge({ storage: db.store() });
  opens = createPageOpens(db.tables());
});
afterEach(() => db.remove());

const write = async (scope: string, at: string, body = at, author = 'agent:chat') =>
  (await knowledge.upsertPage({ scope, path: at, name: `The ${at} page`, body, author })).page;

function routes(over: { testData?: boolean; heartbeatMs?: number; onError?: () => void } = {}) {
  const source = createKnowledgeMap({
    knowledge,
    orgScope: ORG,
    opens,
    getThread: async (id, resourceId) => {
      const thread = THREADS[id];
      return thread?.owner === resourceId ? { id, title: thread.title } : undefined;
    },
    ...(over.testData ? { testData: { scope: TEST_DATA_SCOPE, opens: testOpens() } } : {}),
  });
  return createKnowledgeMapRoutes({
    source,
    edits: createKnowledgeEdits({ knowledge, sharedScopes: [ORG], soleUserId: 'me' }),
    defaultResourceId: 'me',
    heartbeatMs: over.heartbeatMs ?? 60_000,
    ...(over.onError ? { onError: over.onError } : {}),
  });
}

async function mapFor(resourceId?: string, options?: Parameters<typeof routes>[0]) {
  const call = ctx(resourceId ? { resourceId } : {});
  await find(routes(options), '/agent-controller/knowledge/map', 'GET').handler(call.c);
  return call.captured.body as Required<MapStart>;
}

async function detailsFor(id: string, resourceId: string) {
  const call = ctx({ param: { id }, resourceId });
  await find(routes(), '/agent-controller/knowledge/pages/:id', 'GET').handler(call.c);
  return { status: call.captured.status, body: call.captured.body as MapPageDetails };
}

describe('GET /agent-controller/knowledge/map', () => {
  it('returns each page with its topic, links, author, last change and opens per agent', async () => {
    const guides = await write(ORG, 'guides');
    const refund = await write(ORG, 'guides/refund', 'See nothing.', 'agent:research');
    const nested = await write(ORG, 'guides/refund/late', `After [[${ORG}#guides/refund]].`);
    const loose = await write(ORG, 'loose');
    await knowledge.addNote({ scope: ORG, path: 'loose', text: 'A note', author: 'agent:chat' });
    const open = (agentId: string, at: number) =>
      opens.record({ pageId: refund.id, agentId, resourceId: 'me', threadId: 't', at });
    await open('chat', 1);
    await open('chat', 5);
    await open('research', 3);

    const map = await mapFor();
    const byId = new Map(map.pages.map((p) => [p.id, p]));
    expect(byId.size).toBe(4);
    expect(byId.get(guides.id)?.topicId).toBe(guides.id);
    expect(byId.get(nested.id)).toMatchObject({ topicId: guides.id, path: 'guides/refund/late' });
    // A top page with nothing under it has no topic yet.
    expect(byId.get(loose.id)).not.toHaveProperty('topicId');
    expect(byId.get(loose.id)?.notes).toBe(1);
    expect(byId.get(refund.id)).toMatchObject({
      name: 'The guides/refund page',
      updatedBy: 'agent:research',
      updatedAt: refund.updatedAt.getTime(),
      opens: { chat: { last: 5, count: 2 }, research: { last: 3, count: 1 } },
    });
    expect(map.links).toEqual([{ from: nested.id, to: refund.id, kind: 'body' }]);
  });

  it("never shows a user another user's own pages", async () => {
    await write(ORG, 'shared');
    await write('resource:alice', 'diary');
    const bobs = await write('resource:bob', 'diary');
    const alice = await mapFor('alice');
    expect(alice.pages.map((p) => [p.name, p.own ?? false]).sort()).toEqual([
      ['The diary page', true],
      ['The shared page', false],
    ]);
    expect(alice.pages.some((p) => p.id === bobs.id)).toBe(false);
    expect((await mapFor()).pages.map((p) => p.name)).toEqual(['The shared page']);
  });

  it('returns more pages than Mastra lists at once', async () => {
    await Promise.all([...Array(3)].map((_, i) => write(ORG, `t${i}`)));
    for (let i = 0; i < 105; i++) await write(ORG, `t0/p${i}`);
    expect((await mapFor()).pages).toHaveLength(108);
  });

  it('brings the test pages through the same route, marked, only while they are on', async () => {
    await addTestData(knowledge);
    await write(ORG, 'real');
    const map = await mapFor(undefined, { testData: true });
    const test = map.pages.filter((p) => p.test);
    expect(test).toHaveLength(48);
    expect(map.pages.filter((p) => !p.test).map((p) => p.name)).toEqual(['The real page']);
    expect(new Set(test.map((p) => p.topicId).filter(Boolean)).size).toBe(7);
    const counted = test.flatMap((p) => Object.values(p.opens)).reduce((n, o) => n + o.count, 0);
    expect(counted).toBe(testOpens().length);
    expect(map.links.length).toBeGreaterThan(0);

    expect((await mapFor()).pages.map((p) => p.name)).toEqual(['The real page']);
  });

  it('is not registered without Knowledge', () => {
    expect(createKnowledgeMapRoutes(undefined)).toEqual([]);
  });
});

describe('GET /agent-controller/knowledge/table', () => {
  const ask = async (query: Record<string, string>) => {
    const call = ctx({ resourceId: 'me', query });
    await find(routes(), '/agent-controller/knowledge/table', 'GET').handler(call.c);
    return call.captured;
  };

  it('counts the pages every agent asked for has read', async () => {
    const page = await write(ORG, 'returns');
    await write(ORG, 'bikes');
    for (const agentId of ['chat', 'a,b']) {
      await opens.record({
        pageId: page.id,
        agentId,
        resourceId: 'me',
        threadId: 't-alice',
        at: 1,
      });
    }
    const row = { topicId: '', name: '', pages: 2 };
    // An id with a comma in it is still one column.
    expect(await ask({ columns: 'chat,a%2Cb,data' })).toEqual({
      status: 200,
      body: { rows: [{ ...row, by: { chat: 1, 'a,b': 1 } }] },
    });
    expect((await ask({ groups: '1' })).body).toEqual({ rows: [{ ...row, by: { 'g:': 1 } }] });
    expect((await ask({ groups: '0', look: 'nobody' })).body).toEqual({
      rows: [{ ...row, pages: 1, by: {} }],
    });
  });

  it.each<Record<string, string>>([
    {},
    { groups: 'x' },
    { columns: '%' },
    { groups: '1', by: 'me' },
  ])('refuses %o', async (query) => expect((await ask(query)).status).toBe(400));
});

describe('GET /agent-controller/knowledge/find', () => {
  type Found = { matches: { name: string }[]; related: { name: string }[]; more?: true };
  const ask = async (q: string, options?: Parameters<typeof routes>[0], resourceId = 'me') => {
    const call = ctx({ resourceId, query: { q } });
    await find(routes(options), '/agent-controller/knowledge/find', 'GET').handler(call.c);
    const { matches, related, more } = call.captured.body as Found;
    const names = (pages: { name: string }[]) => pages.map((p) => p.name);
    return { matches: names(matches), related: names(related), more };
  };

  it('lists only the pages with the word, also the made-up ones, by name first', async () => {
    await addTestData(knowledge);
    const { matches } = await ask('refund', { testData: true });
    expect(matches.slice(0, 2)).toEqual(['Refunds', 'Returns']);
    expect(matches).toContain('Cancelled orders');
    expect(matches).not.toContain('Gift orders');
    expect(await ask('refund')).toMatchObject({ matches: [], related: [] });
  });

  it('looks for every word, in the text and the notes together', async () => {
    await write(ORG, 'one', 'Bikes are blue.');
    await write(ORG, 'two', 'Bikes are red.');
    await knowledge.addNote({ scope: ORG, path: 'one', text: 'Sold in May', author: 'user:me' });
    expect((await ask('“bikes” may?')).matches).toEqual(['The one page']);
    expect((await ask(' ?! ')).matches).toEqual([]);
  });

  it('does not find a page by the code of a link in its text', async () => {
    await write(ORG, 'guides/refund');
    await write(ORG, 'linking', `See [[${ORG}#guides/refund]].`);
    expect((await ask('chat-kit')).matches).toEqual([]);
    expect((await ask('refund')).matches).toEqual(['The guides/refund page', 'The linking page']);
  });

  it('keeps pages near in meaning apart, and leaves out those without text', async () => {
    const near = [
      await write(ORG, 'money', 'Money back.'),
      await write(ORG, 'refund', 'A refund.'),
      await write(ORG, 'empty', ' '),
      await write('resource:bob', 'secret', 'Money back.'),
    ];
    vi.spyOn(knowledge, 'searchPages').mockResolvedValue(
      near.map((page) => ({ type: 'page' as const, page })),
    );
    expect(await ask('refund')).toMatchObject({
      matches: ['The refund page'],
      related: ['The money page'],
    });
  });

  it("never finds another user's own pages", async () => {
    await write('resource:alice', 'diary', 'A refund for Alice.');
    expect((await ask('refund', {}, 'alice')).matches).toEqual(['The diary page']);
    expect(await ask('refund', {}, 'bob')).toMatchObject({ matches: [], related: [] });
  });

  it('says when there are too many to look through', async () => {
    await Promise.all(Array.from({ length: 101 }, (_, i) => write(ORG, `p${i}`, 'refund')));
    const { matches, more } = await ask('refund');
    expect(matches).toHaveLength(100);
    expect(more).toBe(true);
  });

  it('refuses a question longer than a person types', async () => {
    const call = ctx({ resourceId: 'me', query: { q: 'a'.repeat(1_001) } });
    await find(routes(), '/agent-controller/knowledge/find', 'GET').handler(call.c);
    expect(call.captured.status).toBe(400);
  });
});

describe('GET /agent-controller/knowledge/pages', () => {
  const ask = async (query: Record<string, string>) => {
    const call = ctx({ resourceId: 'me', query });
    await find(routes(), '/agent-controller/knowledge/pages', 'GET').handler(call.c);
    return call.captured as { status: number; body: { pages?: { name: string }[] } };
  };

  it('answers with the pages of what was asked for', async () => {
    const page = await write(ORG, 'returns');
    const other = await write(ORG, 'bikes', 'bikes', 'user:me');
    await opens.record({
      pageId: page.id,
      agentId: 'chat',
      resourceId: 'me',
      threadId: 't-alice',
      at: 1,
    });
    await opens.record({
      pageId: other.id,
      agentId: 'data',
      resourceId: 'me',
      threadId: 't-alice',
      at: 1,
    });
    const names = async (query: Record<string, string>) =>
      (await ask(query)).body.pages?.map((p) => p.name).sort();
    expect(await names({})).toEqual(['The bikes page', 'The returns page']);
    expect(await names({ agent: 'chat' })).toEqual(['The returns page']);
    expect(await names({ by: 'people' })).toEqual(['The bikes page']);
    // Both agents read pages without a topic most, so they are the one group.
    expect(await names({ group: '' })).toHaveLength(2);
    expect(await names({ groupsAfter: '1' })).toEqual([]);
    expect(await names({ topic: '', limit: '1' })).toHaveLength(1);
  });

  it.each<Record<string, string>>([
    { offset: '-1' },
    { limit: '201' },
    { groupsAfter: 'x' },
    { since: '1.5' },
    { by: 'me' },
    { look: 'new' },
    { with: 'chat' },
    { order: 'latest' },
    { agent: 'chat', order: 'name' },
  ])('refuses %o', async (query) => expect((await ask(query)).status).toBe(400));
});

describe('GET /agent-controller/knowledge/pages/:id', () => {
  it("returns the page's text, notes, links, changes and opens", async () => {
    const a = await write(ORG, 'a', 'Text of a');
    const b = await write(ORG, 'b', `Links to [[${ORG}#a]].`);
    await knowledge.addNote({ scope: ORG, path: 'a', text: 'Noted', author: 'agent:chat' });
    await opens.record({
      pageId: a.id,
      agentId: 'chat',
      resourceId: 'alice',
      threadId: 't-alice',
      at: 9,
    });
    const { body } = await detailsFor(a.id, 'alice');
    expect(body.page).toMatchObject({ id: a.id, body: 'Text of a', version: expect.any(Number) });
    expect(body.notes.map((n) => [n.text, n.by])).toEqual([['Noted', 'agent:chat']]);
    expect(body.linkedFrom).toEqual([b.id]);
    expect(body.linksTo).toEqual([]);
    expect(body.changes.map((c) => c.action).sort()).toEqual(['note-added', 'page-created']);
    expect(body.opens).toEqual([
      { agentId: 'chat', at: 9, thread: { id: 't-alice', title: 'Returns' } },
    ]);
  });

  it("links the user's own conversation, never another user's", async () => {
    const page = await write(ORG, 'a');
    const storage = await knowledge.getStorage();
    for (const [author, sourceThreadId] of [
      ['agent:chat', 't-alice'],
      ['agent:research', 't-bob'],
    ] as const) {
      await storage.addNote({
        pageId: page.id,
        text: `From ${author}`,
        stampScopeIds: [page.scopeId],
        mentions: [],
        provenance: { author, sourceThreadId },
      });
    }
    await opens.record({
      pageId: page.id,
      agentId: 'chat',
      resourceId: 'bob',
      threadId: 't-bob',
      at: 1,
    });
    const { body } = await detailsFor(page.id, 'alice');
    expect(body.notes.map((n) => n.thread?.id)).toEqual(['t-alice', undefined]);
    expect(body.opens).toEqual([{ agentId: 'chat', at: 1 }]);
    const text = JSON.stringify(body);
    expect(text).not.toContain('t-bob');
    expect(text).not.toContain('Secret plans');
  });

  it("answers 404 for another user's page and for one that isn't there", async () => {
    const page = await write('resource:bob', 'diary');
    expect((await detailsFor(page.id, 'alice')).status).toBe(404);
    expect((await detailsFor('nope', 'alice')).status).toBe(404);
    expect((await detailsFor(page.id, 'bob')).status).toBe(200);
  });
});

describe('GET /agent-controller/knowledge/feed', () => {
  /** The feed as a list of events that grows, and a way to end it. */
  async function feed(resourceId: string, options?: Parameters<typeof routes>[0]) {
    const abort = new AbortController();
    const route = find(routes(options), '/agent-controller/knowledge/feed', 'GET');
    const res = (await route.handler(ctx({ resourceId, signal: abort.signal }).c)) as Response;
    // biome-ignore lint/suspicious/noExplicitAny: each event has its own data
    const events: { event: string; data: any }[] = [];
    const state = { done: false };
    void (async () => {
      const decoder = new TextDecoder();
      let text = '';
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        text += decoder.decode(chunk, { stream: true });
        const parts = text.split('\n\n');
        text = parts.pop() ?? '';
        for (const part of parts) {
          const [, event = '', data = ''] = part.match(/^event: (.*)\ndata: (.*)$/s) ?? [];
          events.push({ event, data: JSON.parse(data) });
        }
      }
      state.done = true;
    })();
    const of = (name: string) => events.filter((e) => e.event === name).map((e) => e.data);
    return { events, of, state, end: () => abort.abort() };
  }

  it('sends the map, then each change and open, and nothing of another user', async () => {
    const page = await write(ORG, 'a');
    const live = await feed('alice');
    await vi.waitFor(() => expect(live.of('snapshot')).toHaveLength(1));
    expect(live.of('snapshot')[0]).toMatchObject({ heartbeatMs: 60_000, links: [] });
    expect(live.of('snapshot')[0].pages.map((p: { id: string }) => p.id)).toEqual([page.id]);

    // Bob's page changes nothing in what Alice sees.
    await write('resource:bob', 'diary');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(live.of('update')).toEqual([]);

    const added = await write(ORG, 'b', `To [[${ORG}#a]].`);
    await vi.waitFor(() => {
      const updates = live.of('update') as KnowledgeMapUpdate[];
      expect(updates.flatMap((u) => u.pages.map((p) => p.id))).toEqual([added.id]);
      expect(updates.at(-1)?.links).toEqual({
        of: [added.id],
        links: [{ from: added.id, to: page.id, kind: 'body' }],
      });
    });

    await opens.record({
      pageId: page.id,
      agentId: 'chat',
      resourceId: 'alice',
      threadId: 't-alice',
      at: 7,
    });
    await vi.waitFor(() =>
      expect(live.of('update').at(-1).pages).toMatchObject([
        { id: page.id, opens: { chat: { last: 7, count: 1 } } },
      ]),
    );

    await knowledge.removePage({ scope: ORG, path: 'b' });
    await vi.waitFor(() => expect(live.of('update').at(-1).removed).toEqual([added.id]));
    live.end();
    await vi.waitFor(() => expect(live.state.done).toBe(true));
  });

  it('sends a heartbeat, and ends when the map can’t be read so the page starts afresh', async () => {
    const onError = vi.fn();
    const live = await feed('alice', { heartbeatMs: 10, onError });
    await vi.waitFor(() => expect(live.of('heartbeat').length).toBeGreaterThan(1));
    await vi.waitFor(() => expect(live.of('snapshot')).toHaveLength(1));
    vi.spyOn(opens, 'summary').mockRejectedValueOnce(new Error('database gone'));
    await write(ORG, 'a');
    await vi.waitFor(() => expect(live.state.done).toBe(true));
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
