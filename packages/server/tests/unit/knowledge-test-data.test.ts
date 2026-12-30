import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createChatKnowledge, READ_ONLY_TOOLS } from '../../src/mastra/lib/knowledge';
import {
  addTestData,
  removeTestData,
  TEST_DATA_SCOPE,
  testOpens,
} from '../../src/mastra/lib/knowledge-test-data';

/** The knowledge map's sample pages (KNOWLEDGE_TEST_DATA), over a libSQL file per case. */

const REAL_SCOPE = 'org:chat-kit';
let dir: string;
let knowledge: ReturnType<typeof createChatKnowledge>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-test-data-'));
  knowledge = createChatKnowledge({
    storage: new LibSQLStore({ id: path.basename(dir), url: `file:${dir}/k.db` }),
  });
  await knowledge.upsertPage({
    scope: REAL_SCOPE,
    path: 'real',
    name: 'Real page',
    body: 'Our own returns rule.',
  });
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function pagesIn(address: string) {
  const storage = await knowledge.getStorage();
  const [scope] = await storage.getScopesByAddress([address]);
  if (!scope) return [];
  const read = await knowledge.readScopeFor([address]);
  const { pages } = await storage.listPages({ read, scopeId: scope.id, limit: 200 });
  return pages.filter((p) => !p.deletedAt && !p.isScope).map((p) => ({ ...p, top: scope.id }));
}

async function search(principals: string[], query: string): Promise<string> {
  const tools = knowledge.createTools({ ...READ_ONLY_TOOLS, principals });
  // biome-ignore lint/suspicious/noExplicitAny: a tool's execute context is Mastra-internal
  const result = await (tools.knowledge_search as any).execute({ query, limit: 50 }, {});
  return JSON.stringify(result);
}

describe('knowledge test data', () => {
  it('adds at least 6 topics and 40 pages, some without a topic, from agents and a person', async () => {
    await addTestData(knowledge);
    const pages = await pagesIn(TEST_DATA_SCOPE);
    const parents = new Set(pages.map((p) => p.parentId));
    const top = pages.filter((p) => !p.parentId || p.parentId === p.top);
    expect(top.filter((p) => parents.has(p.id)).length).toBeGreaterThanOrEqual(6);
    expect(top.filter((p) => !parents.has(p.id)).length).toBeGreaterThanOrEqual(1);
    expect(pages.length).toBeGreaterThanOrEqual(40);
    const authors = new Set(
      pages.map((p) => (p as { createdBy?: { author?: string } }).createdBy?.author),
    );
    expect([...authors].sort()).toEqual([
      'agent:chat',
      'agent:research',
      'agent:writer',
      'user:test-person',
    ]);
  });

  it('links only to pages that exist, and leaves one topic nobody opened', async () => {
    await addTestData(knowledge);
    const pages = await pagesIn(TEST_DATA_SCOPE);
    const byId = new Map(pages.map((p) => [p.id, p]));
    const pathOf = (id: string | null): string => {
      const p = id ? byId.get(id) : undefined;
      if (!p) return '';
      const above = pathOf(p.parentId);
      return above ? `${above}/${p.key}` : `${p.key}`;
    };
    const paths = new Set(pages.map((p) => pathOf(p.id)));
    const links = pages.flatMap((p) => [...(p.body ?? '').matchAll(/\[\[[^#]+#([^\]]+)\]\]/g)]);
    expect(links.length).toBeGreaterThan(20);
    for (const [, target] of links) expect(paths).toContain(target);

    const opened = new Set(testOpens().map((o) => o.path));
    for (const p of opened) expect(paths).toContain(p);
    const topics = new Set([...paths].filter((p) => p.includes('/')).map((p) => p.split('/')[0]));
    const unused = [...topics].filter((t) => ![...opened].some((p) => p.startsWith(`${t}/`)));
    expect(unused).toEqual(['workshop']);
  });

  it('is never found by an agent run, only by a reader of its own scope', async () => {
    await addTestData(knowledge);
    const agent = await search([REAL_SCOPE, 'resource:u1', 'thread:t1'], 'returns bikes');
    expect(agent).toContain('Real page');
    expect(agent).not.toContain(TEST_DATA_SCOPE);
    expect(await search([TEST_DATA_SCOPE], 'returns bikes')).toContain(TEST_DATA_SCOPE);
  });

  it('starting twice adds nothing and keeps an edit', async () => {
    expect(await addTestData(knowledge)).toBeGreaterThan(40);
    const before = await pagesIn(TEST_DATA_SCOPE);
    await knowledge.upsertPage({
      scope: TEST_DATA_SCOPE,
      path: 'orders/returns',
      name: 'Returns',
      body: 'edited',
    });
    expect(await addTestData(knowledge)).toBe(0);
    const after = await pagesIn(TEST_DATA_SCOPE);
    expect(after.length).toBe(before.length);
    expect(after.find((p) => p.name === 'Returns')?.body).toBe('edited');
  });

  it('starts over when an earlier start was cut off', async () => {
    await knowledge.upsertPage({ scope: TEST_DATA_SCOPE, path: 'half', name: 'Half written' });
    const added = await addTestData(knowledge);
    const pages = await pagesIn(TEST_DATA_SCOPE);
    expect(pages.length).toBe(added);
    expect(pages.some((p) => p.name === 'Half written')).toBe(false);
  });

  it('off removes every test page, leaves real pages, and can be turned on again', async () => {
    const real = await pagesIn(REAL_SCOPE);
    const added = await addTestData(knowledge);
    await removeTestData(knowledge);
    expect(await pagesIn(TEST_DATA_SCOPE)).toEqual([]);
    expect(await search([TEST_DATA_SCOPE], 'returns bikes')).toContain('"results":[]');
    expect(await pagesIn(REAL_SCOPE)).toEqual(real);
    expect(await removeTestData(knowledge)).toBe(0);
    expect(await addTestData(knowledge)).toBe(added);
    expect((await pagesIn(TEST_DATA_SCOPE)).length).toBe(added);
  });
});
