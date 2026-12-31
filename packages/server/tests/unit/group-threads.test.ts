import { describe, expect, it } from 'vitest';
import { createGroupRouter, namedMembers, speakersOf } from '../../src/mastra/lib/group-threads';
import { createTestDatabase } from '../helpers/database';

describe('group threads', () => {
  const members = [
    { id: 'writer', name: 'Writer' },
    { id: 'review', name: 'Reviewer' },
  ];
  it('finds @named members in the order named, by name or id, each once', () => {
    expect(namedMembers('@Reviewer then @writer, and @review again', members)).toEqual([
      members[1],
      members[0],
    ]);
    expect(namedMembers('no names here, me@writer.com', members)).toEqual([]);
  });

  it('keeps the speakers of the latest 300 replies, oldest first, whatever their ids', async () => {
    const db = await createTestDatabase();
    try {
      const storage = db.store();
      await storage.init();
      const memory = await storage.getStore('memory');
      const at = new Date();
      // From before the list: an object, its keys in the order Postgres would give.
      const metadata = { chatKitSpeakers: { b: 'writer', aa: 'review' } };
      await memory?.saveThread({
        thread: { id: 't', resourceId: 'me', title: 't', createdAt: at, updatedAt: at, metadata },
      });
      const router = createGroupRouter({ storage } as unknown as Parameters<
        typeof createGroupRouter
      >[0]);
      // Ids that sort against the order they are written in.
      const ids = Array.from({ length: 301 }, (_, i) => `m${999 - i}`);
      for (const id of ids) await router.recordSpeaker('t', id, 'writer');
      await router.recordSpeaker('t', ids[300] ?? '', 'review');
      const saved = speakersOf((await memory?.getThreadById({ threadId: 't' }))?.metadata);
      expect(saved.map(([id]) => id)).toEqual(ids.slice(1));
      expect(saved.at(-1)).toEqual([ids[300], 'review']);
    } finally {
      await db.remove();
    }
  });
});
