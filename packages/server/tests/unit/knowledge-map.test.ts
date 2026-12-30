import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { createKnowledgeEdits } from '../../src/mastra/lib/knowledge-edits';
import {
  createKnowledgeMap,
  type KnowledgeMap,
  type KnowledgeMapUpdate,
  type MapPageDetails,
  mapUpdate,
} from '../../src/mastra/lib/knowledge-map';
import { addTestData, TEST_DATA_SCOPE, testOpens } from '../../src/mastra/lib/knowledge-test-data';
import { createPageOpens } from '../../src/mastra/lib/page-opens';
import { createKnowledgeMapRoutes } from '../../src/mastra/routes/knowledge-map';
import { ctx, find } from '../helpers/route-harness';

/**
 * The knowledge map's routes over real Knowledge pages in a libSQL file: what each user
 * sees, one page's details, and the live feed.
 */

const ORG = 'org:chat-kit';
/** Every conversation, by its owner. */
const THREADS: Record<string, { owner: string; title: string }> = {
  't-alice': { owner: 'alice', title: 'Returns' },
  't-bob': { owner: 'bob', title: 'Secret plans' },
};

let dir: string;
let knowledge: ReturnType<typeof createChatKnowledge>;
let opens: ReturnType<typeof createPageOpens>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-map-'));
  const url = `file:${dir}/k.db`;
  knowledge = createChatKnowledge({ storage: new LibSQLStore({ id: path.basename(dir), url }) });
  opens = createPageOpens(createClient({ url }));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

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
  return call.captured.body as KnowledgeMap;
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
      expect(updates.at(-1)?.links).toHaveLength(1);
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

describe('conversations on the map', () => {
  /** A page, and a change to it (a note) that an agent makes in a conversation. */
  const writeIn = async (threadId: string, at: string) => {
    const page = await write(ORG, at);
    const storage = await knowledge.getStorage();
    const note = await storage.addNote({
      pageId: page.id,
      text: 'Noted',
      stampScopeIds: [page.scopeId],
      mentions: [],
      provenance: { author: 'agent:writer', sourceThreadId: threadId },
    });
    return { page, at: note.createdAt.getTime() };
  };

  it('has each conversation that opened or changed a page, for its owner only', async () => {
    const refunds = await writeIn('t-alice', 'refunds');
    const prices = await write(ORG, 'prices');
    await writeIn('t-bob', 'prices');
    const open = (pageId: string, resourceId: string, threadId: string, at: number) =>
      opens.record({ pageId, agentId: 'chat', resourceId, threadId, at });
    const later = Date.now() + 60_000;
    await open(prices.id, 'alice', 't-alice', later);
    await open(prices.id, 'alice', 't-alice', later - 5);
    // A deleted conversation is not linked.
    await open(prices.id, 'alice', 't-gone', later);

    const { conversations } = await mapFor('alice');
    expect(conversations).toEqual([
      {
        id: 't-alice',
        title: 'Returns',
        pages: [
          { pageId: prices.id, agentId: 'chat', opened: later },
          { pageId: refunds.page.id, agentId: 'writer', changed: refunds.at },
        ],
      },
    ]);
    expect((await mapFor('bob')).conversations.map((c) => c.title)).toEqual(['Secret plans']);
    expect((await mapFor('carol')).conversations).toEqual([]);
  });

  it('leaves out a conversation whose page is gone', async () => {
    await writeIn('t-alice', 'refunds');
    await knowledge.removePage({ scope: ORG, path: 'refunds', author: 'user:alice' });
    expect((await mapFor('alice')).conversations).toEqual([]);
  });

  it('sends the conversations again only when they changed', () => {
    const map: KnowledgeMap = { pages: [], links: [], conversations: [] };
    const conversations = [{ id: 't', title: 'New', pages: [] }];
    expect(mapUpdate(map, { ...map })).toBeUndefined();
    expect(mapUpdate(map, { ...map, conversations })).toEqual({
      pages: [],
      removed: [],
      conversations,
    });
  });
});
