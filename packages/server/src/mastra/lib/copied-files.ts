import type { Client } from '@libsql/client';
import { whenFree } from './when-free';

/**
 * Which source files were copied into Knowledge (bead mastra-chat-kit-m7r.7). A file is copied
 * once; from then on its page in the database is the real one, so this has to outlive the
 * page: a page someone deleted must not come back at the next start.
 */
export interface CopiedFiles {
  /** The paths copied from a source so far. */
  list(sourceId: string): Promise<Set<string>>;
  add(sourceId: string, path: string): Promise<void>;
}

const CREATE = `CREATE TABLE IF NOT EXISTS chat_kit_copied_files (
  source_id TEXT NOT NULL,
  path TEXT NOT NULL,
  copied_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, path)
)`;

/** Kept in a table of the kit's own, made on first use. */
export function createCopiedFiles(client: Client): CopiedFiles {
  return {
    async list(sourceId) {
      await whenFree(() => client.execute(CREATE));
      const { rows } = await client.execute({
        sql: 'SELECT path FROM chat_kit_copied_files WHERE source_id = ?',
        args: [sourceId],
      });
      return new Set(rows.map((r) => String(r.path)));
    },
    async add(sourceId, path) {
      await whenFree(() =>
        client.execute({
          sql: 'INSERT OR IGNORE INTO chat_kit_copied_files (source_id, path, copied_at) VALUES (?, ?, ?)',
          args: [sourceId, path, Date.now()],
        }),
      );
    },
  };
}
