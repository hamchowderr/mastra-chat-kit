import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { env } from '../../src/lib/env';
import type { Database } from '../../src/mastra/lib/database';
import { getSharedStore, POSTGRES_SCHEMA } from '../../src/mastra/lib/storage';
import { createWorkThreads } from '../../src/mastra/lib/work-threads';
import { createTestDatabase, type TestDatabase } from '../helpers/database';

/** The database under the kit's own tables, and a first start on an empty one. */

let db: TestDatabase;
beforeEach(async () => {
  db = await createTestDatabase();
});
afterEach(() => db.remove());

describe('database', () => {
  const make = async (database: Database) => {
    const table = database.table('things');
    await database.run(
      `CREATE TABLE IF NOT EXISTS ${table} (id ${database.counter}, name TEXT, at BIGINT)`,
    );
    return table;
  };

  it('puts each value in its place, counts ids up and keeps a time in milliseconds', async () => {
    const database = db.tables();
    const table = await make(database);
    const at = 1_798_700_000_123;
    for (const name of ['a', "b'; --"]) {
      await database.run(`INSERT INTO ${table} (name, at) VALUES (?, ?)`, [name, at]);
    }
    const rows = await database.run(`SELECT * FROM ${table} WHERE at = ? AND name <> ?`, [at, 'a']);
    expect(rows.map((r) => [Number(r.id), r.name, Number(r.at)])).toEqual([[2, "b'; --", at]]);
  });

  it('answers the same rows over a new connection', async () => {
    const first = db.tables();
    const table = await make(first);
    await first.run(`INSERT INTO ${table} (name, at) VALUES (?, ?)`, ['a', 1]);
    const second = db.tables();
    expect(await second.run(`SELECT name FROM ${second.table('things')}`)).toHaveLength(1);
  });

  it('lets work threads recover on an empty database', async () => {
    const threads = createWorkThreads({
      storage: db.store(),
      getController: () => Promise.reject(new Error('not needed')),
    } as unknown as Parameters<typeof createWorkThreads>[0]);
    await expect(threads.recover()).resolves.toBeUndefined();
  });

  // Supabase serves `public` over the web (docs/postgres.md), so nothing of the kit goes there.
  it.runIf(env.DATABASE_URL)('keeps every table out of the public schema', async () => {
    const store = getSharedStore() as ReturnType<typeof getSharedStore> & {
      db: { any(sql: string): Promise<{ schema: string }[]> };
    };
    await store.init();
    const tables = await store.db.any(
      "SELECT table_schema AS schema FROM information_schema.tables WHERE table_name LIKE 'mastra_%' OR table_name LIKE 'chat_kit_%'",
    );
    const schemas = new Set(tables.map((t) => t.schema));
    expect(schemas).toContain(POSTGRES_SCHEMA);
    expect(schemas).not.toContain('public');
  });
});
