import type { Client, InValue } from '@libsql/client';
import type { PostgresStore } from '@mastra/pg';
import { whenFree } from './when-free';

/**
 * The database under the kit's own tables (page-opens.ts, copied-files.ts), so each is written
 * once for libSQL and Postgres. Mastra's stores do this for everything Mastra keeps.
 *
 * Both understand `CREATE TABLE IF NOT EXISTS` and `ON CONFLICT`. Two things to mind: a time in
 * milliseconds needs `BIGINT` (a Postgres `INTEGER` is too small), and Postgres answers a
 * BIGINT or a COUNT as a string, so read numbers with `Number()`.
 */
export type Database = {
  /** Runs one statement and answers its rows. A `?` stands for each value, in order. */
  run(sql: string, values?: InValue[]): Promise<Record<string, unknown>[]>;
  /** How a statement names one of the kit's tables. */
  table(name: string): string;
  /** The type of a column that counts up by itself, as a primary key. */
  readonly counter: string;
};

/** `client` is for the kit's own tables only: it opens its connection again when it was refused. */
export function libsqlDatabase(client: Client): Database {
  return {
    run: async (sql, values = []) =>
      (
        await whenFree(
          () => client.execute({ sql, args: values }),
          // A refused statement stays half open on its connection (@libsql/client 0.18.0),
          // which can then be refused for good, long after the lock is gone.
          () => client.reconnect(),
        )
      ).rows,
    table: (name) => name,
    counter: 'INTEGER PRIMARY KEY AUTOINCREMENT',
  };
}

/** Beside Mastra's tables, over the same connections. `schema` is the store's own. */
export function postgresDatabase(store: PostgresStore, schema: string): Database {
  return {
    run: async (sql, values = []) => {
      // Makes the schema when nobody has used the store yet; after that it answers at once.
      await store.init();
      let n = 0;
      return store.db.any(
        sql.replace(/\?/g, () => `$${++n}`),
        values,
      );
    },
    table: (name) => `"${schema}".${name}`,
    counter: 'BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY',
  };
}
