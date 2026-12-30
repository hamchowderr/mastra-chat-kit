/**
 * Re-embeds every Knowledge page and note, from the start, in batches.
 *
 *   pnpm --filter @mastra-chat-kit/server knowledge:reembed
 *
 * Run it once on a database that already holds Knowledge pages, after upgrading past
 * @mastra/core 1.90. That release made semantic search check page and note revisions,
 * so vectors written by an older core are ignored: until this finishes, knowledge_search
 * falls back to keyword-only matching. A fresh database does not need it, because the
 * boot copy (`copyChatKnowledge`) and the agent's own writes embed as they go.
 *
 * Stop the server first (it writes Knowledge at boot and during runs). The run is safe
 * to repeat: each page's vectors are overwritten in place. If any page fails, fix the
 * cause and run it again from the start.
 */
import { chatKnowledge } from '../src/mastra/lib/chat-knowledge';

const RATE_LIMIT_WAIT_MS = 30_000;

async function main() {
  const total = { pages: 0, notes: 0, items: 0 };
  const failed: Array<{ kind: string; id: string; error: string }> = [];
  let cursor: string | undefined;

  do {
    const result = await chatKnowledge.reembed({ cursor, limit: 100 });
    total.pages += result.embedded.pages;
    total.notes += result.embedded.notes;
    total.items += result.embedded.items;
    failed.push(...result.failed);
    for (const page of result.overChunkCap) {
      console.warn(
        `  page ${page.pageId} is over the chunk cap (${page.chunks} chunks): its tail is keyword-only`,
      );
    }
    console.log(`  ${total.pages} page(s), ${total.notes} note(s) embedded so far`);
    if (result.rateLimited) {
      console.log(`  rate limited, waiting ${RATE_LIMIT_WAIT_MS / 1000}s`);
      await new Promise((r) => setTimeout(r, RATE_LIMIT_WAIT_MS));
    }
    cursor = result.nextCursor;
  } while (cursor);

  for (const f of failed) console.error(`  failed ${f.kind} ${f.id}: ${f.error}`);
  console.log(
    `Re-embedded ${total.pages} page(s), ${total.notes} note(s) and ${total.items} item(s); ${failed.length} failed.`,
  );
  if (failed.length > 0) {
    throw new Error(
      'Some pages failed. Fix the cause and run knowledge:reembed again from the start.',
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
