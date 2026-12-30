/**
 * # Test data for the knowledge map (KNOWLEDGE_TEST_DATA, off by default)
 *
 * Sample topics, pages, notes, links and opens, so the map can be looked at before agents
 * have written real pages. The pages live in a scope of their own, `org:test-data`, which
 * no agent run holds: an agent can't find, read or quote them.
 *
 * On: the pages are written once, so an edit made to them stays. Off: the scope is removed.
 */

import type { Knowledge } from '@mastra/core/knowledge';
import {
  TEST_LOOSE_PAGES,
  TEST_TOPICS,
  type TestAgent,
  type TestPage,
  type TestWriter,
} from './knowledge-test-pages';

export const TEST_DATA_SCOPE = 'org:test-data';

/** Written last, so its presence means an earlier start wrote everything. */
const LAST_PAGE = 'about-this-test-data';

const authorOf = (by: TestWriter) => (by === 'person' ? 'user:test-person' : `agent:${by}`);
const withLinks = (body: string) =>
  body.replace(/\(([a-z-]+\/[a-z-]+)\)/g, `[[${TEST_DATA_SCOPE}#$1]]`);

const TEST_PAGES: { path: string; page: TestPage }[] = [
  ...TEST_TOPICS.flatMap((t) => t.pages.map((page) => ({ path: `${t.key}/${page.key}`, page }))),
  ...TEST_LOOSE_PAGES.map((page) => ({ path: page.key, page })),
];

/** One sample open: which agent opened which test page, and when. */
export type TestOpen = { path: string; agentId: TestAgent; at: Date };

/** Every sample open, counted back from `now`: the last one, then the earlier ones 5 hours apart. */
export function testOpens(now = new Date()): TestOpen[] {
  return TEST_PAGES.flatMap(({ path, page }) =>
    Object.entries(page.opens ?? {}).flatMap(([agentId, [hoursAgo, count]]) =>
      Array.from({ length: count }, (_, i) => ({
        path,
        agentId: agentId as TestAgent,
        at: new Date(now.getTime() - (hoursAgo + i * 5) * 3_600_000),
      })),
    ),
  );
}

/** Remove the test scope with everything in it. Returns how many pages went. */
export async function removeTestData(knowledge: Knowledge): Promise<number> {
  // deleteScope wants the page count confirmed; a wrong one is refused with the real one.
  let expectedPages = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await knowledge.deleteScope({ scope: TEST_DATA_SCOPE, expectedPages });
    if (result.status === 'completed') return result.deleted;
    if (result.reason !== 'count_changed') return 0;
    expectedPages = result.actualPages;
  }
  throw new Error('The knowledge test data kept changing while it was being removed.');
}

/** Write the test pages. Returns how many, or 0 when an earlier start already did. */
export async function addTestData(knowledge: Knowledge): Promise<number> {
  const storage = await knowledge.getStorage();
  const [scope] = await storage.getScopesByAddress([TEST_DATA_SCOPE]);
  if (scope) {
    const read = await knowledge.readScopeFor([TEST_DATA_SCOPE]);
    if (await storage.getPageByPath({ scopeId: scope.id, path: [LAST_PAGE], read })) return 0;
  }
  // A start that was cut off left some of the pages: begin again.
  await removeTestData(knowledge);

  const write = (path: string, by: TestWriter, name: string, body: string, description?: string) =>
    knowledge.upsertPage({
      scope: TEST_DATA_SCOPE,
      path,
      name,
      body,
      author: authorOf(by),
      ...(description ? { description } : {}),
    });
  for (const t of TEST_TOPICS) await write(t.key, 'person', t.name, t.description, t.description);
  for (const { path, page } of TEST_PAGES) {
    await write(path, page.by, page.name, withLinks(page.body));
    if (page.note) {
      const [by, text] = page.note;
      await knowledge.addNote({ scope: TEST_DATA_SCOPE, path, text, author: authorOf(by) });
    }
  }
  await write(
    LAST_PAGE,
    'person',
    'About this test data',
    'These pages are made up. Agents never see them. Set KNOWLEDGE_TEST_DATA=false and restart to remove them.',
  );
  return TEST_TOPICS.length + TEST_PAGES.length + 1;
}
