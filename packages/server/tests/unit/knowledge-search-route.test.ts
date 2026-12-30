import { InMemoryStore } from '@mastra/core/storage';
import { beforeAll, describe, expect, it } from 'vitest';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { createKnowledgeRoutes, type KnowledgeHitView } from '../../src/mastra/routes/knowledge';
import { ctx, deps, find } from '../helpers/route-harness';

/**
 * The workbench's Knowledge search (GET /agent-controller/knowledge/search) calls Mastra's
 * Knowledge.searchPages with a read built by readScopeFor from the signed-in user: the
 * shared org scope plus their own resource scope, never another user's.
 */

const knowledge = createChatKnowledge({ storage: new InMemoryStore() });
const route = find(
  createKnowledgeRoutes(
    deps({
      knowledge: { instance: knowledge, orgScope: 'org:chat-kit', defaultResourceId: 'shared' },
    }),
  ),
  '/agent-controller/knowledge/search',
  'GET',
);

beforeAll(async () => {
  await knowledge.upsertPage({
    scope: 'org:chat-kit',
    path: 'guides/deploy',
    name: 'Deploying',
    body: 'How to deploy the kit to Vercel with Turso.',
  });
  await knowledge.upsertPage({
    scope: 'resource:alice',
    path: 'notes',
    name: 'Alice deploy notes',
    body: 'Deploy on Fridays.',
  });
  await knowledge.upsertPage({
    scope: 'resource:bob',
    path: 'notes',
    name: 'Bob deploy notes',
    body: 'Bob deploys at night.',
  });
});

async function search(q: string, resourceId?: string) {
  const call = ctx({ query: { q }, ...(resourceId ? { resourceId } : {}) });
  await route.handler(call.c);
  return (call.captured.body as { hits: KnowledgeHitView[] }).hits;
}

describe('Knowledge search for the signed-in user', () => {
  it("finds the shared pages and the user's own, not another user's", async () => {
    const hits = await search('deploy', 'alice');
    expect(hits.map((h) => h.name).sort()).toEqual(['Alice deploy notes', 'Deploying']);
    expect(hits.find((h) => h.name === 'Alice deploy notes')?.own).toBe(true);
    expect(hits.find((h) => h.name === 'Deploying')?.own).toBe(false);
    expect(hits.find((h) => h.name === 'Deploying')?.excerpt).toContain('Vercel');
  });

  it('reads as the shared user without a signed-in user, and answers nothing for an empty query', async () => {
    expect((await search('deploy')).map((h) => h.name)).toEqual(['Deploying']);
    expect(await search('  ')).toEqual([]);
  });

  it('is not registered without Knowledge', () => {
    expect(createKnowledgeRoutes(deps({}))).toEqual([]);
  });
});
