import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import type { MastraCompositeStore } from '@mastra/core/storage';
import { LibSQLStore } from '@mastra/libsql';
import { PostgresStore } from '@mastra/pg';
import { type Database, libsqlDatabase, postgresDatabase } from '../../src/mastra/lib/database';

/**
 * An empty database for one test case, and a folder beside it: a libSQL file, or a schema of
 * its own on Postgres when TEST_DATABASE_URL is set. Every call to `store` or `tables` is a new
 * connection to the same data, as after a restart.
 */
export type TestDatabase = {
  dir: string;
  store(): MastraCompositeStore;
  /** For the kit's own tables. */
  tables(): Database;
  remove(): Promise<void>;
};

export async function createTestDatabase(): Promise<TestDatabase> {
  const dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-test-'));
  const name = path.basename(dir);
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) {
    const url = `file:${dir}/test.db`;
    return {
      dir,
      store: () => new LibSQLStore({ id: name, url }),
      tables: () => libsqlDatabase(createClient({ url })),
      remove: () => rm(dir, { recursive: true, force: true }),
    };
  }

  const schemaName = `test_${globalThis.crypto.randomUUID().replaceAll('-', '')}`;
  const opened: PostgresStore[] = [];
  const open = () => {
    const store = new PostgresStore({ id: name, connectionString, schemaName, max: 4 });
    opened.push(store);
    return store;
  };
  return {
    dir,
    store: open,
    tables: () => postgresDatabase(open(), schemaName),
    async remove() {
      await open().db.none(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      await Promise.all(opened.map((store) => store.close()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
