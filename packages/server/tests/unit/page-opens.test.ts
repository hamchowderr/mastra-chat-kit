import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { LibSQLStore } from '@mastra/libsql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { addTestData, removeTestData } from '../../src/mastra/lib/knowledge-test-data';
import { createPageOpens, followPageChanges, openedPageId } from '../../src/mastra/lib/page-opens';

/** Saved page opens, over a libSQL file per case, beside real Knowledge pages. */

let dir: string;
let url: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-opens-'));
  url = `file:${dir}/k.db`;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const store = () => createPageOpens(createClient({ url }));
const open = (pageId: string, at = 1) => ({
  pageId,
  agentId: 'chat',
  resourceId: 'me',
  threadId: 't1',
  at,
});

describe('page opens store', () => {
  it('keeps opens over a restart, newest first', async () => {
    const first = store();
    await first.record(open('a', 1));
    await first.record(open('b', 2));
    const second = store();
    expect(await second.list()).toEqual([open('b', 2), open('a', 1)]);
    expect(await second.list('a')).toEqual([open('a', 1)]);
  });

  it('saves once another connection lets go of the write lock, without blocking it', async () => {
    const opens = store();
    await opens.record(open('a', 1));
    const lock = await createClient({ url }).transaction('write');
    const saving = opens.record(open('b', 2));
    // The holder keeps running while the open waits.
    await new Promise((resolve) => setTimeout(resolve, 120));
    await lock.execute('CREATE TABLE held (id INTEGER)');
    await lock.commit();
    await saving;
    expect(await opens.list('b')).toHaveLength(1);
  });

  it('tells its listeners after an open is saved', async () => {
    const opens = store();
    const heard = vi.fn();
    const stop = opens.onOpen(heard);
    await opens.record(open('a'));
    expect(heard).toHaveBeenCalledWith(open('a'));
    stop();
    await opens.record(open('b'));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('removes a deleted page’s opens and moves a merged page’s', async () => {
    const knowledge = createChatKnowledge({
      storage: new LibSQLStore({ id: path.basename(dir), url }),
    });
    const opens = store();
    const onError = vi.fn();
    followPageChanges(knowledge, opens, onError);
    const page = async (name: string) =>
      (await knowledge.upsertPage({ scope: 'org:x', path: name, name, body: name })).page;
    const [gone, from, into] = [await page('gone'), await page('from'), await page('into')];
    for (const p of [gone, from, into]) await opens.record(open(p.id));

    await knowledge.removePage({ scope: 'org:x', path: 'gone' });
    await vi.waitFor(async () => expect(await opens.list(gone.id)).toEqual([]));
    await (await knowledge.getStorage()).mergePages({
      sourceId: from.id,
      targetId: into.id,
      sourceVersion: from.version,
      provenance: { author: 'host' },
    });
    await vi.waitFor(async () => expect(await opens.list(into.id)).toHaveLength(2));
    expect(await opens.list(from.id)).toEqual([]);
    expect(onError).not.toHaveBeenCalled();
  });

  it('removes the opens of pages deleted with their scope', async () => {
    const knowledge = createChatKnowledge({
      storage: new LibSQLStore({ id: path.basename(dir), url }),
    });
    const opens = store();
    followPageChanges(knowledge, opens);
    const ids = new Set<string>();
    knowledge.onChange((e) => {
      if (e.kind === 'page' && e.op === 'create') ids.add(e.pageId);
    });
    await addTestData(knowledge);
    const id = [...ids][0] ?? '';
    await opens.record(open(id));
    await removeTestData(knowledge);
    await vi.waitFor(async () => expect(await opens.list(id)).toEqual([]));
  });
});

describe('openedPageId', () => {
  it('takes the page of a read, as an object or as text', () => {
    expect(openedPageId({ page: { id: 'p1', ref: 'org:x#a' } })).toBe('p1');
    expect(openedPageId('{"page":{"id":"p1"}}')).toBe('p1');
  });
  it('takes nothing from a scope’s own page, a list of scopes or an error', () => {
    expect(openedPageId({ page: { id: 's1', address: 'org:x' } })).toBeUndefined();
    expect(openedPageId({ scopes: [] })).toBeUndefined();
    expect(openedPageId('Knowledge page "x" not found')).toBeUndefined();
    expect(openedPageId(undefined)).toBeUndefined();
  });
});
