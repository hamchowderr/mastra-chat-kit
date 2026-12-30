/**
 * # The chat kit's Knowledge instance
 *
 * lib/knowledge.ts holds the env-free pieces; this file binds them to env: the shared
 * libSQL store and vector index (the same database as memory and threads), the local
 * fastembed embedder, the org scope every run holds, and the folder copied in at boot.
 *
 * Pages live in `org:chat-kit`. A run holds that scope (the agent's `scopes`) as an
 * editor, plus its own `resource:<user>` and `thread:<id>` scopes from Memory, so a fact
 * one user asks the agent to keep for themselves goes in their resource scope.
 */

import { createClient } from '@libsql/client';
import { fastembed } from '@mastra/fastembed';
import { env } from '../../lib/env';
import { createCopiedFiles } from './copied-files';
import { copyNotes, createChatKnowledge, folderSource } from './knowledge';
import { createKnowledgeEdits } from './knowledge-edits';
import { createKnowledgeMap } from './knowledge-map';
import { addTestData, removeTestData, TEST_DATA_SCOPE, testOpens } from './knowledge-test-data';
import { getSharedStore, getSharedVector } from './memory';
import { createPageOpens, followPageChanges } from './page-opens';

/** The org scope every chat run holds, where the shared pages live. */
export const KNOWLEDGE_SCOPE = 'org:chat-kit';

export const chatKnowledge = createChatKnowledge({
  storage: getSharedStore(),
  vector: getSharedVector(),
  embedder: fastembed,
});

/** For the kit's own tables, in the same database as the pages: Mastra's store keeps its client private. */
const client = createClient({
  url: env.TURSO_DATABASE_URL,
  ...(env.TURSO_AUTH_TOKEN ? { authToken: env.TURSO_AUTH_TOKEN } : {}),
});

/** Which agent opened which page (lib/page-opens.ts). */
export const chatPageOpens = createPageOpens(client);
followPageChanges(chatKnowledge, chatPageOpens);

/** What the knowledge map shows (lib/knowledge-map.ts). */
export const chatKnowledgeMap = createKnowledgeMap({
  knowledge: chatKnowledge,
  orgScope: KNOWLEDGE_SCOPE,
  opens: chatPageOpens,
  getThread: async (threadId, resourceId) => {
    const memory = await getSharedStore().getStore('memory');
    const thread = await memory?.getThreadById({ threadId, resourceId });
    // Checked here too: another user's conversation must never be linked.
    return thread?.resourceId === resourceId
      ? { id: thread.id, title: thread.title ?? '' }
      : undefined;
  },
  ...(env.KNOWLEDGE_TEST_DATA ? { testData: { scope: TEST_DATA_SCOPE, opens: testOpens() } } : {}),
});

/** What a person may change from the map (lib/knowledge-edits.ts). `sharedUserId`: the user of a server without sign-in. */
export const chatKnowledgeEdits = (sharedUserId: string) =>
  createKnowledgeEdits({
    knowledge: chatKnowledge,
    sharedScopes: [KNOWLEDGE_SCOPE, ...(env.KNOWLEDGE_TEST_DATA ? [TEST_DATA_SCOPE] : [])],
    ...(env.MASTRA_JWT_SECRET ? {} : { soleUserId: sharedUserId }),
  });

/** Copy the new files of KNOWLEDGE_DIR into the org scope. index.ts runs it at boot. */
export function copyChatKnowledge() {
  return copyNotes(
    chatKnowledge,
    KNOWLEDGE_SCOPE,
    folderSource(env.KNOWLEDGE_DIR),
    createCopiedFiles(client),
  );
}

/** Add or remove the map's test pages, as KNOWLEDGE_TEST_DATA says. index.ts runs it at boot. */
export async function applyTestData(on = env.KNOWLEDGE_TEST_DATA) {
  return on
    ? { added: await addTestData(chatKnowledge) }
    : { removed: await removeTestData(chatKnowledge) };
}
