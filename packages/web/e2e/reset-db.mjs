import { rmSync } from 'node:fs';

/**
 * Empty the e2e database (E2E_DB_FILE, set by playwright.config.ts) so each run starts
 * with no history: threads, messages, working memory and the recall index all live in
 * this one libSQL file. Left over from an earlier run they change what Memory recalls,
 * which makes the AIMock fixtures match differently.
 *
 * It runs in the server's own start command, before the server opens the file.
 * Playwright's `globalSetup` runs after the servers are up, so a reset there deletes a
 * database that is in use, and the server then fails on every write.
 */
const file = process.env.E2E_DB_FILE;
if (!file) throw new Error('E2E_DB_FILE is not set');
for (const f of [file, `${file}-shm`, `${file}-wal`]) rmSync(f, { force: true });
