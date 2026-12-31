import { createClient } from '@libsql/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { libsqlDatabase } from '../../src/mastra/lib/database';
import { createChatKnowledge } from '../../src/mastra/lib/knowledge';
import { addTestData, removeTestData } from '../../src/mastra/lib/knowledge-test-data';
import { createPageOpens, followPageChanges, openedPageId } from '../../src/mastra/lib/page-opens';
import { createTestDatabase, type TestDatabase } from '../helpers/database';

/** Saved page opens, over a database per case, beside real Knowledge pages. */

let db: TestDatabase;
beforeEach(async () => {
  db = await createTestDatabase();
});
afterEach(() => db.remove());

const store = () => createPageOpens(db.tables());
const DAY = 24 * 3_600_000;
const START = Date.now() - DAY;
/** `at` counts in milliseconds from a day ago. */
const open = (pageId: string, at = 1) => ({
  pageId,
  agentId: 'chat',
  resourceId: 'me',
  threadId: 't1',
  at: START + at,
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

  // Only a libSQL file has one lock for all writers, so this case always uses one.
  it('saves once another connection lets go of the write lock, without blocking it', async () => {
    const url = `file:${db.dir}/lock.db`;
    const opens = createPageOpens(libsqlDatabase(createClient({ url })));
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
    const stop = opens.onChange(heard);
    await opens.record(open('a'));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    await opens.record(open('b'));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('counts the opens from before the totals once, and keeps the counts of old ones', async () => {
    const tables = db.tables();
    const history = tables.table('chat_kit_page_opens');
    const saved = async (pageId: string, at: number) =>
      tables.run(
        `INSERT INTO ${history} (page_id, agent_id, resource_id, thread_id, opened_at) VALUES (?, 'chat', 'me', 't1', ?)`,
        [pageId, at],
      );
    // The history as an earlier version of the kit left it: no totals, and opens of any age.
    await store().list();
    await tables.run(`DROP TABLE ${tables.table('chat_kit_page_reads')}`);
    const old = START - 100 * DAY;
    await saved('a', old);
    await saved('a', START);
    await saved('b', old);

    const expected = [
      { pageId: 'a', agentId: 'chat', last: START, count: 2 },
      { pageId: 'b', agentId: 'chat', last: old, count: 1 },
    ];
    const summary = async () =>
      (await store().summary()).sort((x, y) => x.pageId.localeCompare(y.pageId));
    expect(await summary()).toEqual(expected);
    // Starting again counts nothing twice, and only the recent single open is still there.
    expect(await summary()).toEqual(expected);
    expect((await store().list()).map((o) => o.at)).toEqual([START]);

    await store().record(open('a', 5));
    expect(await store().summary(['a'])).toEqual([
      { pageId: 'a', agentId: 'chat', last: START + 5, count: 3 },
    ]);
  });

  it('adds up the counts of merged pages, with the later time', async () => {
    const opens = store();
    const heard = vi.fn();
    await opens.record(open('from', 9));
    await opens.record(open('into', 3));
    await opens.record({ ...open('from', 4), agentId: 'research' });
    opens.onChange(heard);
    await opens.mergePage('from', 'into');
    const rows = (await opens.summary()).sort((x, y) => x.agentId.localeCompare(y.agentId));
    expect(rows).toEqual([
      { pageId: 'into', agentId: 'chat', last: START + 9, count: 2 },
      { pageId: 'into', agentId: 'research', last: START + 4, count: 1 },
    ]);
    expect(heard).toHaveBeenCalledWith(['from', 'into']);
    await opens.removePage('into');
    expect(await opens.summary()).toEqual([]);
  });

  it('removes a deleted page’s opens and moves a merged page’s', async () => {
    const knowledge = createChatKnowledge({
      storage: db.store(),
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
      storage: db.store(),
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
