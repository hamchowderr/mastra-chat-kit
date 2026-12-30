import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { Knowledge, knowledgeMemoryScopes } from '@mastra/core/knowledge';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKnowledgeEdits } from '../../src/mastra/lib/knowledge-edits';
import { createKnowledgeMap, type MapPageDetails } from '../../src/mastra/lib/knowledge-map';
import { createPageOpens } from '../../src/mastra/lib/page-opens';
import { createKnowledgeMapRoutes } from '../../src/mastra/routes/knowledge-map';
import { ctx, find } from '../helpers/route-harness';

/**
 * A person's changes from the knowledge map (bead mastra-chat-kit-m7r.7), through the routes
 * and over real Knowledge pages in a libSQL file. `restart` opens the same file afresh.
 */

const ORG = 'org:chat-kit';
/** Everyone reads it, nobody but the host writes it. */
const READ_ONLY = 'handbook:all';
const PAGE = '/agent-controller/knowledge/pages/:id';

let dir: string;
let knowledge: Knowledge;
let routes: ReturnType<typeof createKnowledgeMapRoutes>;

function start() {
  const url = `file:${dir}/k.db`;
  knowledge = new Knowledge({
    id: 'knowledge',
    name: 'Knowledge',
    description: 'test',
    scopes: {
      ...knowledgeMemoryScopes(),
      'handbook:$name': { access: [{ principal: 'self', role: 'viewer' }] },
    },
    storage: new LibSQLStore({ id: `${path.basename(dir)}-${Math.random()}`, url }),
  });
  routes = createKnowledgeMapRoutes({
    source: createKnowledgeMap({
      knowledge,
      orgScope: ORG,
      opens: createPageOpens(createClient({ url })),
      getThread: async () => undefined,
      testData: { scope: READ_ONLY, opens: [] },
    }),
    edits: createKnowledgeEdits({
      knowledge,
      sharedScopes: [ORG, READ_ONLY],
      soleUserId: 'me',
    }),
    defaultResourceId: 'me',
  });
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-edits-'));
  start();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

type Method = 'GET' | 'PATCH' | 'POST' | 'DELETE';
async function call(
  method: Method,
  id: string,
  { user, body, version }: { user?: string; body?: unknown; version?: number } = {},
) {
  const { c, captured } = ctx({
    param: { id },
    body,
    ...(user ? { resourceId: user } : {}),
    ...(version ? { query: { version: String(version) } } : {}),
  });
  await find(routes, method === 'POST' ? `${PAGE}/notes` : PAGE, method).handler(c);
  return captured;
}
const details = async (id: string, user = 'alice') =>
  (await call('GET', id, { user })).body as MapPageDetails & {
    can: { note: boolean; edit: boolean; delete: boolean };
  };
const write = async (at: string, scope = ORG, body = 'first text') =>
  (await knowledge.upsertPage({ scope, path: at, name: at, body, author: 'agent:chat' })).page;

describe('a person changes a page', () => {
  it('saves text, a move and a note as theirs, and they outlive a restart', async () => {
    const page = await write('refunds');
    const topic = await write('policies');
    const user = 'alice';
    expect(
      await call('PATCH', page.id, { user, body: { version: page.version, body: 'better text' } }),
    ).toMatchObject({ status: 200 });
    const { version } = (await details(page.id)).page;
    expect(
      await call('PATCH', page.id, { user, body: { version, topicId: topic.id } }),
    ).toMatchObject({ status: 200 });
    expect(
      await call('POST', page.id, { user, body: { text: ' Ask Dana first. ' } }),
    ).toMatchObject({ status: 200 });

    start();
    const after = await details(page.id);
    expect(after.page).toMatchObject({
      body: 'better text',
      name: 'refunds',
      topicId: topic.id,
      path: 'policies/refunds',
      updatedBy: 'user:alice',
    });
    expect(after.notes).toMatchObject([{ text: 'Ask Dana first.', by: 'user:alice' }]);
    expect(after.changes.map((c) => [c.action, c.by])).toEqual([
      ['note-added', 'user:alice'],
      ['page-moved', 'user:alice'],
      ['page-updated', 'user:alice'],
      ['page-created', 'agent:chat'],
    ]);

    // And back out of the topic.
    const out = { version: after.page.version, topicId: null };
    expect(await call('PATCH', page.id, { user, body: out })).toMatchObject({ status: 200 });
    expect((await details(page.id)).page.path).toBe('refunds');
  });

  it('writes over nothing when an agent changed the page meanwhile', async () => {
    const page = await write('refunds');
    const topic = await write('policies');
    await write('refunds', ORG, 'the agent’s new text');
    const user = 'alice';
    for (const change of [{ body: 'mine' }, { topicId: topic.id }]) {
      expect(
        await call('PATCH', page.id, { user, body: { version: page.version, ...change } }),
      ).toMatchObject({ status: 409, body: { conflict: true } });
    }
    expect(await call('DELETE', page.id, { version: page.version })).toMatchObject({
      status: 409,
      body: { conflict: true },
    });
    expect((await details(page.id)).page).toMatchObject({
      body: 'the agent’s new text',
      path: 'refunds',
    });
  });

  it('refuses a move that would put two pages at one address, or under a page of another scope', async () => {
    const page = await write('refunds');
    const topic = await write('policies');
    await write('policies/refunds');
    const elsewhere = await write('mine', 'resource:alice');
    const move = (topicId: string) =>
      call('PATCH', page.id, { user: 'alice', body: { version: page.version, topicId } });
    expect(await move(topic.id)).toMatchObject({
      status: 409,
      body: { error: 'A page with the same address is already there.' },
    });
    expect((await move(elsewhere.id)).status).toBe(404);
    expect((await move(page.id)).status).toBe(400);
  });

  it('refuses a note over Mastra’s limit with the reason, and a request without its fields', async () => {
    const page = await write('refunds');
    const long = await call('POST', page.id, {
      user: 'alice',
      body: { text: 'word '.repeat(400) },
    });
    expect(long).toMatchObject({ status: 400 });
    expect((long.body as { error: string }).error).toContain('250 token limit');
    expect((await call('POST', page.id, { body: { text: '  ' } })).status).toBe(400);
    expect((await call('PATCH', page.id, { body: { body: 'no version' } })).status).toBe(400);
    expect((await call('PATCH', page.id, { body: { version: 1 } })).status).toBe(400);
    expect((await call('DELETE', page.id)).status).toBe(400);
  });
});

describe('who may change what', () => {
  /** Every way to change a page, sent straight to the server. */
  const tryAll = async (id: string, version: number, user: string) => [
    (await call('PATCH', id, { user, body: { version, body: 'x' } })).status,
    (await call('PATCH', id, { user, body: { version, topicId: null } })).status,
    (await call('POST', id, { user, body: { text: 'x' } })).status,
    (await call('DELETE', id, { user, version })).status,
  ];

  it('refuses a page the person may read but not write', async () => {
    const page = await write('rules', READ_ONLY);
    expect((await details(page.id)).can).toEqual({ note: false, edit: false, delete: false });
    expect(await tryAll(page.id, page.version, 'alice')).toEqual([403, 403, 403, 403]);
    // The one person on a server without sign-in included.
    expect(await tryAll(page.id, page.version, 'me')).toEqual([403, 403, 403, 403]);
    expect((await details(page.id)).page).toMatchObject({ body: 'first text', notes: 0 });
  });

  it('answers for another person’s page as if it were not there', async () => {
    const page = await write('diary', 'resource:bob');
    expect(await tryAll(page.id, page.version, 'alice')).toEqual([404, 404, 404, 404]);
    expect(await tryAll('no-such-page', 1, 'alice')).toEqual([404, 404, 404, 404]);
    expect((await details(page.id, 'bob')).page.body).toBe('first text');
  });

  it('lets a person delete their own page, and a shared one only when nobody else signs in', async () => {
    const shared = await write('refunds');
    const own = await write('mine', 'resource:alice');
    expect((await details(shared.id)).can).toEqual({ note: true, edit: true, delete: false });
    expect((await call('DELETE', shared.id, { user: 'alice', version: 1 })).status).toBe(403);
    expect((await details(own.id)).can.delete).toBe(true);
    expect((await call('DELETE', own.id, { user: 'alice', version: own.version })).status).toBe(
      200,
    );

    const under = await write('refunds/late');
    expect(await call('DELETE', shared.id, { version: shared.version })).toMatchObject({
      status: 409,
      body: { error: expect.stringContaining('pages under it') },
    });
    expect((await call('DELETE', under.id, { version: under.version })).status).toBe(200);
    expect((await call('DELETE', shared.id, { version: shared.version })).status).toBe(200);
    expect((await call('GET', shared.id)).status).toBe(404);
  });
});
