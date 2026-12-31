import type { Database } from './database';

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

/** Kept in a table of the kit's own, made on first use. */
export function createCopiedFiles(db: Database): CopiedFiles {
  const table = db.table('chat_kit_copied_files');
  return {
    async list(sourceId) {
      await db.run(`CREATE TABLE IF NOT EXISTS ${table} (
        source_id TEXT NOT NULL,
        path TEXT NOT NULL,
        copied_at BIGINT NOT NULL,
        PRIMARY KEY (source_id, path)
      )`);
      const rows = await db.run(`SELECT path FROM ${table} WHERE source_id = ?`, [sourceId]);
      return new Set(rows.map((r) => String(r.path)));
    },
    async add(sourceId, path) {
      await db.run(
        `INSERT INTO ${table} (source_id, path, copied_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
        [sourceId, path, Date.now()],
      );
    },
  };
}
