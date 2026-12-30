import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageRelative } from '../../src/lib/env';
import { createCopiedFiles } from '../../src/mastra/lib/copied-files';
import {
  copyNotes,
  createChatKnowledge,
  folderSource,
  pagePath,
  splitFrontmatter,
  toPage,
} from '../../src/mastra/lib/knowledge';

/**
 * The env-free Knowledge pieces (lib/knowledge.ts): documents → pages, the folder
 * source, and copying a source's documents into a scope once. Each case gets its own
 * libSQL file, so no state leaks between them or into the shared test database.
 */

const SAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../knowledge');
const SCOPE = 'org:test';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-knowledge-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function knowledgeIn(file: string) {
  return createChatKnowledge({
    storage: new LibSQLStore({ id: `k-${path.basename(file)}`, url: `file:${file}` }),
  });
}

async function pageNames(knowledge: ReturnType<typeof createChatKnowledge>): Promise<string[]> {
  const storage = await knowledge.getStorage();
  const [scope] = await storage.getScopesByAddress([SCOPE]);
  if (!scope) return [];
  const read = await knowledge.readScopeFor([SCOPE]);
  const { pages } = await storage.listPages({ read, scopeId: scope.id, limit: 200 });
  return pages.filter((p) => !p.deletedAt && !p.isScope).map((p) => p.name);
}

describe('documents → pages', () => {
  it('splits a leading frontmatter block and strips blank lines after it', () => {
    expect(splitFrontmatter('---\nname: X\n---\n\n# Body')).toEqual({
      frontmatter: ['name: X'],
      body: '# Body',
    });
    expect(splitFrontmatter('\n---\nname: X\n---\n').frontmatter).toBeNull();
  });

  it('names a page from frontmatter, then the first heading, then the file name', () => {
    expect(toPage({ path: 'a/b.md', body: '---\nname: "Named"\n---\n# Heading' }).name).toBe(
      'Named',
    );
    expect(toPage({ path: 'a/b.md', body: '# Heading' }).name).toBe('Heading');
    expect(toPage({ path: 'a/b.md', body: 'text' }).name).toBe('b');
  });

  it('keeps the description, drops frontmatter from the body, and strips .md from the path', () => {
    const page = toPage({ path: 'x.md', body: '---\ndescription: short\n---\nbody' });
    expect(page).toEqual({ name: 'x', description: 'short', body: 'body' });
    expect(pagePath('guides/tool-approvals.md')).toBe('guides/tool-approvals');
  });
});

describe('folderSource', () => {
  it('lists the sample folder as posix paths, skipping README.md', async () => {
    const docs = (await folderSource(SAMPLES).list()) ?? [];
    const paths = docs.map((d) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining(['agent-controller.md', 'memory.md', 'guides/tool-approvals.md']),
    );
    expect(paths.some((p) => p.endsWith('README.md'))).toBe(false);
  });

  it('lists null for a folder that does not exist, so nothing is copied', async () => {
    expect(await folderSource(path.join(dir, 'missing')).list()).toBeNull();
  });
});

describe('KNOWLEDGE_DIR resolution', () => {
  const pkg = path.resolve(SAMPLES, '..');

  // `mastra dev` runs the server with its cwd in src/mastra/public.
  it('resolves a relative path against the server package, from any cwd inside it', () => {
    expect(packageRelative('./knowledge', path.join(pkg, 'src/mastra/public'))).toBe(SAMPLES);
    expect(packageRelative('./knowledge', pkg)).toBe(SAMPLES);
  });

  it('keeps an absolute path, and falls back to the cwd with no package.json above it', () => {
    expect(packageRelative('/srv/notes', pkg)).toBe('/srv/notes');
    expect(packageRelative('./knowledge', dir)).toBe(path.join(dir, 'knowledge'));
  });
});

describe('copyNotes', () => {
  const AUTHOR = 'user:me';
  let root: string;
  let knowledge: ReturnType<typeof createChatKnowledge>;
  beforeEach(async () => {
    root = path.join(dir, 'notes');
    await mkdir(path.join(root, 'guides'), { recursive: true });
    await writeFile(path.join(root, 'guides/a.md'), '# A\nretainer');
    await writeFile(path.join(root, 'b.md'), '# B');
    knowledge = knowledgeIn(path.join(dir, 'k.db'));
  });

  /** A server start: what was copied is read from the database, not from memory. */
  const start = () =>
    copyNotes(
      knowledge,
      SCOPE,
      folderSource(root),
      createCopiedFiles(createClient({ url: `file:${path.join(dir, 'k.db')}` })),
    );
  const bodyOf = async (at: string) => {
    const storage = await knowledge.getStorage();
    const [scope] = await storage.getScopesByAddress([SCOPE]);
    const read = await knowledge.readScopeFor([SCOPE]);
    const page = await storage.getPageByPath({
      scopeId: scope?.id ?? '',
      path: at.split('/'),
      read,
    });
    return page?.body;
  };

  it('copies each file once: a changed or removed file leaves its page alone', async () => {
    expect(await start()).toEqual({ created: 2, kept: 0 });
    expect(await bodyOf('guides/a')).toContain('retainer');

    await writeFile(path.join(root, 'guides/a.md'), '# A\nchanged file');
    await rm(path.join(root, 'b.md'));
    expect(await start()).toEqual({ created: 0, kept: 1 });
    expect(await bodyOf('guides/a')).toContain('retainer');
    expect(await pageNames(knowledge)).toContain('B');
  });

  it('keeps an edit made in the database, and writes to no file', async () => {
    await start();
    await knowledge.upsertPage({
      scope: SCOPE,
      path: 'b',
      name: 'B',
      body: 'edited',
      author: AUTHOR,
    });
    await start();
    expect(await bodyOf('b')).toBe('edited');
    expect(await readFile(path.join(root, 'b.md'), 'utf-8')).toBe('# B');
  });

  it('copies a new file at the next start, and does not bring back a deleted page', async () => {
    await start();
    await knowledge.removePage({ scope: SCOPE, path: 'b', author: AUTHOR });
    await writeFile(path.join(root, 'c.md'), '# C');
    expect(await start()).toEqual({ created: 1, kept: 2 });
    expect(await pageNames(knowledge)).toEqual(expect.arrayContaining(['A', 'C']));
    expect(await pageNames(knowledge)).not.toContain('B');
  });

  it('leaves a page from before copies were remembered, or an agent, as it is', async () => {
    await knowledge.upsertPage({
      scope: SCOPE,
      path: 'b',
      name: 'Mine',
      body: 'x',
      author: 'agent:chat',
    });
    expect(await start()).toEqual({ created: 1, kept: 1 });
    expect(await bodyOf('b')).toBe('x');
  });

  it('fills the empty page that held other pages, once it has a file of its own', async () => {
    await start();
    expect(await bodyOf('guides')).toBeFalsy();
    await writeFile(path.join(root, 'guides.md'), '# Guides\nAll of them');
    expect(await start()).toEqual({ created: 1, kept: 2 });
    expect(await bodyOf('guides')).toContain('All of them');
  });

  it('copies nothing from a folder that is not there', async () => {
    root = path.join(dir, 'missing');
    expect(await start()).toBeNull();
  });
});
