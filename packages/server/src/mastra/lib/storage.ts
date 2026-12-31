import { createClient } from '@libsql/client';
import type { MastraCompositeStore } from '@mastra/core/storage';
import type { MastraVector } from '@mastra/core/vector';
import { LibSQLStore, LibSQLVector } from '@mastra/libsql';
import { PgVector, PostgresStore } from '@mastra/pg';
import { env } from '../../lib/env';
import { type Database, libsqlDatabase, postgresDatabase } from './database';

/**
 * Where everything the kit saves goes: Postgres when DATABASE_URL is set, else libSQL (a
 * local file, or Turso). docs/postgres.md.
 *
 * One store, one vector index and one connection for the kit's own tables, shared by the
 * Mastra instance, every agent's Memory, the AgentController and Knowledge. Passing them
 * explicitly keeps an agent's writes and the controller's reads in the same place: a Memory
 * without a store falls back to a file of its own.
 */

/**
 * Every table lives here on Postgres, not in `public`: Supabase serves `public` over the web to
 * anyone holding the project's public key.
 */
export const POSTGRES_SCHEMA = 'chat_kit';

/** The most connections each pool opens. Few on purpose: a hosted database allows few. */
const STORE_CONNECTIONS = 8;
const VECTOR_CONNECTIONS = 4;

const libsql = {
  url: env.TURSO_DATABASE_URL,
  ...(env.TURSO_AUTH_TOKEN ? { authToken: env.TURSO_AUTH_TOKEN } : {}),
};

let postgres: PostgresStore | undefined;
function getPostgres(connectionString: string): PostgresStore {
  postgres ??= new PostgresStore({
    id: 'mastra-storage',
    connectionString,
    schemaName: POSTGRES_SCHEMA,
    max: STORE_CONNECTIONS,
  });
  return postgres;
}

let store: MastraCompositeStore | undefined;
export function getSharedStore(): MastraCompositeStore {
  store ??= env.DATABASE_URL
    ? getPostgres(env.DATABASE_URL)
    : new LibSQLStore({ id: 'mastra-storage', ...libsql });
  return store;
}

let vector: MastraVector | undefined;
export function getSharedVector(): MastraVector {
  vector ??= env.DATABASE_URL
    ? new PgVector({
        id: 'mastra-vector',
        connectionString: env.DATABASE_URL,
        schemaName: POSTGRES_SCHEMA,
        max: VECTOR_CONNECTIONS,
      })
    : new LibSQLVector({ id: 'mastra-vector', ...libsql });
  return vector;
}

let database: Database | undefined;
/** For the kit's own tables, beside Mastra's. */
export function getSharedDatabase(): Database {
  database ??= env.DATABASE_URL
    ? postgresDatabase(getPostgres(env.DATABASE_URL), POSTGRES_SCHEMA)
    : libsqlDatabase(createClient(libsql));
  return database;
}
