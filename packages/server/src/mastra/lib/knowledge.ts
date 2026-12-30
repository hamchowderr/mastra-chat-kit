/**
 * # Knowledge (Mastra Knowledge, experimental in @mastra/core 1.82+)
 *
 * The agent's knowledge base: markdown pages stored in libSQL next to memory, in the
 * org scope (`org:<id>`). The chat agent searches and reads them with
 * `knowledge_search` / `knowledge_read`, cites the page it used, and records new facts
 * with `knowledge_note` / `knowledge_page`. No RAG pipeline is involved: pages are found
 * by keyword search, blended with semantic search when a vector store and embedder are
 * passed.
 *
 * ## Where the pages come from
 *
 * A NoteSource lists markdown documents and `copyNotes` copies each into a scope once. From
 * then on the page in the database is the real one: agents and people change it there, and
 * a later change to the document no longer reaches it. index.ts copies new files at boot
 * from `folderSource(KNOWLEDGE_DIR)`.
 *
 * A Notion, Drive or GitHub importer is another NoteSource, copied into the same scope
 * or a scope of its own. Another project reuses these pages by pointing its own
 * Knowledge at the same database and holding the same scope, or by copying this file
 * and copying in the same folder.
 *
 * Env-free: callers pass config, so tests build everything over fixtures without
 * booting the env schema. The env-bound instance is lib/chat-knowledge.ts.
 *
 * Knowledge APIs are experimental: @mastra/core is pinned exactly, re-test on every bump.
 */

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Knowledge, knowledgeMemoryScopes } from '@mastra/core/knowledge';
import type { MastraCompositeStore } from '@mastra/core/storage';
import type { MastraVector } from '@mastra/core/vector';
import type { CopiedFiles } from './copied-files';

type KnowledgeEmbedder = ConstructorParameters<typeof Knowledge>[0]['embedder'];

/** One markdown document a source offers, at its source-relative posix path (`guides/memory.md`). */
export type SourceDoc = { path: string; body: string };

/**
 * A place notes come from. `list()` returns every document the source offers right now,
 * or `null` when it has nothing to say (a folder that isn't there).
 */
export interface NoteSource {
  /** Stable id: pages are attributed to `sync:<id>`, and copied files are remembered by it. */
  readonly id: string;
  list(): Promise<SourceDoc[] | null>;
}

// ── Knowledge instance ────────────────────────────────────────────────────────

export type ChatKnowledgeConfig = {
  /**
   * Its own store, so the agent works without being registered on a Mastra instance
   * (tests build agents on an in-memory Mastra).
   */
  storage: MastraCompositeStore;
  /** With an embedder, knowledge_search blends keyword and semantic results. */
  vector?: MastraVector;
  embedder?: KnowledgeEmbedder;
};

export function createChatKnowledge(config: ChatKnowledgeConfig): Knowledge {
  return new Knowledge({
    id: 'knowledge',
    name: 'Knowledge',
    description:
      'The knowledge base: docs copied from the knowledge folder (how this kit works), plus facts and decisions users asked the agent to remember.',
    scopes: { ...knowledgeMemoryScopes() },
    storage: config.storage,
    ...(config.vector && config.embedder
      ? { vector: config.vector, embedder: config.embedder }
      : {}),
    tools: true,
    pinnedContext: true,
  });
}

/** The read tools alone (search, read, list, activity), for a run that must not write: the research specialist. */
export const READ_ONLY_TOOLS = { write: false, pinnedContext: false } as const;

// ── Documents → pages ─────────────────────────────────────────────────────────

/** The frontmatter block and the body after it. Only a block that starts on the first line counts. */
export function splitFrontmatter(text: string): { frontmatter: string[] | null; body: string } {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== '---') return { frontmatter: null, body: text };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { frontmatter: null, body: text };
  return {
    frontmatter: lines.slice(1, end),
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, ''),
  };
}

function frontmatterValue(frontmatter: string[] | null, key: string): string | undefined {
  const line = frontmatter?.find((l) => l.startsWith(`${key}:`));
  const value = line
    ?.slice(key.length + 1)
    .trim()
    .replace(/^["']|["']$/g, '');
  return value || undefined;
}

/** A document's page path: its source path without `.md` (`guides/memory.md` → `guides/memory`). */
export function pagePath(docPath: string): string {
  return docPath.replace(/\.md$/, '');
}

/** Page name, description and body for a document. */
export function toPage(doc: SourceDoc): { name: string; description?: string; body: string } {
  const { frontmatter, body } = splitFrontmatter(doc.body);
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const fileName = path.posix.basename(pagePath(doc.path));
  const description = frontmatterValue(frontmatter, 'description');
  return {
    name: frontmatterValue(frontmatter, 'name') ?? heading ?? fileName,
    // Knowledge caps descriptions at 100 tokens; a long one is cut, not refused.
    ...(description ? { description: description.slice(0, 300) } : {}),
    body,
  };
}

// ── Sources ───────────────────────────────────────────────────────────────────

/**
 * Every markdown file under `root`, as source-relative posix paths. Dotfiles and
 * `README.md` files are skipped, so a folder can explain itself without becoming a
 * page. A `root` that does not exist lists `null` (a deployed image may ship none).
 */
export function folderSource(root: string, id = 'folder'): NoteSource {
  async function walk(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map((e) => {
        if (e.name.startsWith('.') || e.name === 'README.md') return Promise.resolve([]);
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return walk(full);
        return Promise.resolve(e.name.endsWith('.md') ? [full] : []);
      }),
    );
    return nested.flat();
  }
  return {
    id,
    async list() {
      const files = await walk(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!files) return null;
      return Promise.all(
        files.sort().map(async (file) => ({
          path: path.relative(root, file).split(path.sep).join('/'),
          body: await readFile(file, 'utf-8'),
        })),
      );
    },
  };
}

// ── Copy ──────────────────────────────────────────────────────────────────────

/** `kept`: documents left alone, copied earlier or with a page already at their path. */
export type CopyCounts = { created: number; kept: number };

/**
 * Copy the documents of `source` that were not copied before into `scope`. A page already at
 * a document's path stays as it is. Returns null when the source listed nothing.
 */
export async function copyNotes(
  knowledge: Knowledge,
  scope: string,
  source: NoteSource,
  copied: CopiedFiles,
): Promise<CopyCounts | null> {
  const docs = await source.list();
  if (!docs) return null;
  const author = `sync:${source.id}`;
  const before = await copied.list(source.id);
  const storage = await knowledge.getStorage();
  const read = await knowledge.readScopeFor([scope]);
  const pageAt = async (at: string) => {
    const [scopePage] = await storage.getScopesByAddress([scope]);
    return scopePage
      ? storage.getPageByPath({ scopeId: scopePage.id, path: at.split('/'), read })
      : null;
  };

  const counts: CopyCounts = { created: 0, kept: 0 };
  for (const doc of docs) {
    if (before.has(doc.path)) {
      counts.kept++;
      continue;
    }
    const at = pagePath(doc.path);
    const page = await pageAt(at);
    // An empty page of the copy's own only holds the pages under it: `guides`, for `guides/a`.
    if (page && (page.body || page.updatedBy.author !== author)) {
      counts.kept++;
    } else {
      await knowledge.upsertPage({ scope, path: at, author, ...toPage(doc) });
      counts.created++;
    }
    await copied.add(source.id, doc.path);
  }
  return counts;
}
