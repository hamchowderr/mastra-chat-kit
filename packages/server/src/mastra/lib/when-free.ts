const RETRIES = 6;

/**
 * Runs a write, trying again while another connection holds a local file's write lock. The
 * wait is ours, not the driver's `timeout`: that one blocks the whole process, the lock's
 * holder included, so an agent's own write could never finish meanwhile. `refused` runs after
 * each refusal.
 */
export async function whenFree<T>(
  write: () => Promise<T>,
  refused?: () => Promise<void> | void,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      const code = String((error as { code?: unknown }).code);
      if (attempt >= RETRIES || !/^SQLITE_(BUSY|LOCKED)/.test(code)) throw error;
      await refused?.();
      await new Promise((resolve) => setTimeout(resolve, 50 * 2 ** attempt));
    }
  }
}
