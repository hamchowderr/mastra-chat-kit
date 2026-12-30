// ──────────────────────────────────────────────────────────────────────────
// The knowledge map's routes (beads mastra-chat-kit-m7r.3 and .7), all as the signed-in user:
//
//   GET    /agent-controller/knowledge/map              every page, topic and link they may read
//   GET    /agent-controller/knowledge/pages/:id        one page's text, notes, changes and opens
//   PATCH  /agent-controller/knowledge/pages/:id        its text, or the topic it is under
//   DELETE /agent-controller/knowledge/pages/:id
//   POST   /agent-controller/knowledge/pages/:id/notes  a note on it
//   GET    /agent-controller/knowledge/feed             the map as Server-Sent Events
//
// A change names the version the person read: 409 with `conflict` when the page changed since.
//
// The feed sends a `snapshot` of the map, then an `update` with what changed, and a regular
// `heartbeat` (event-stream.ts). Mastra's change events carry ids only and don't say who may
// read the page, so each change reads the map again as this user and sends the difference.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import type { EditResult, KnowledgeEdits } from '../lib/knowledge-edits';
import { type KnowledgeMap, type KnowledgeMapSource, mapUpdate } from '../lib/knowledge-map';
import { DEFAULT_HEARTBEAT_MS, eventStream } from './event-stream';
import { resourceIdOf } from './resource';

export type KnowledgeMapDeps = {
  source: KnowledgeMapSource;
  edits: KnowledgeEdits;
  /** The one shared user's resource id, for a request without a signed-in user. */
  defaultResourceId: string;
  /** Heartbeat interval for the feed; 15 s by default. */
  heartbeatMs?: number;
  /** Told when a read of the map failed and the feed was closed. */
  onError?: (error: unknown) => void;
};

/** Changes this close together become one update: writing a page emits several. */
const SETTLE_MS = 100;

/** Longer than any page an agent can write in one go, and short enough to refuse junk early. */
const MAX_TEXT = 200_000;

// biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
const jsonOf = async (c: any): Promise<Record<string, unknown>> => {
  const body = await c.req.json().catch(() => undefined);
  return body && typeof body === 'object' ? body : {};
};
const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;
const BAD_REQUEST: EditResult = { status: 400, error: 'Bad request' };

export const createKnowledgeMapRoutes = (deps: KnowledgeMapDeps | undefined) => {
  if (!deps) return [];
  const { source, edits, defaultResourceId, heartbeatMs = DEFAULT_HEARTBEAT_MS } = deps;
  // biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
  const userOf = (c: any) => resourceIdOf(c) ?? defaultResourceId;
  // biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
  const answer = (c: any, result: EditResult) => {
    if ('ok' in result) return c.json(result);
    const { status, ...why } = result;
    return c.json(why, status);
  };
  return [
    registerApiRoute('/agent-controller/knowledge/map', {
      method: 'GET',
      handler: async (c) => c.json(await source.map(userOf(c))),
    }),
    registerApiRoute('/agent-controller/knowledge/pages/:id', {
      method: 'GET',
      handler: async (c) => {
        const id = c.req.param('id') ?? '';
        const [details, can] = await Promise.all([
          source.details(id, userOf(c)),
          edits.rights(id, userOf(c)),
        ]);
        // The same answer for a page that isn't there and one this user may not read.
        return details ? c.json({ ...details, can }) : c.json({ error: 'Page not found' }, 404);
      },
    }),
    registerApiRoute('/agent-controller/knowledge/pages/:id', {
      method: 'PATCH',
      handler: async (c) => {
        const id = c.req.param('id') ?? '';
        const { version, body, topicId } = await jsonOf(c);
        if (!isVersion(version)) return answer(c, BAD_REQUEST);
        if (typeof body === 'string' && body.length <= MAX_TEXT) {
          return answer(c, await edits.saveText(id, userOf(c), version, body));
        }
        if (typeof topicId === 'string' || topicId === null) {
          return answer(c, await edits.moveTo(id, userOf(c), version, topicId));
        }
        return answer(c, BAD_REQUEST);
      },
    }),
    registerApiRoute('/agent-controller/knowledge/pages/:id', {
      method: 'DELETE',
      handler: async (c) => {
        const version = Number(c.req.query('version'));
        if (!isVersion(version)) return answer(c, BAD_REQUEST);
        return answer(c, await edits.remove(c.req.param('id') ?? '', userOf(c), version));
      },
    }),
    registerApiRoute('/agent-controller/knowledge/pages/:id/notes', {
      method: 'POST',
      handler: async (c) => {
        const { text } = await jsonOf(c);
        const note = typeof text === 'string' ? text.trim() : '';
        if (!note || note.length > MAX_TEXT) return answer(c, BAD_REQUEST);
        return answer(c, await edits.addNote(c.req.param('id') ?? '', userOf(c), note));
      },
    }),
    registerApiRoute('/agent-controller/knowledge/feed', {
      method: 'GET',
      handler: async (c) => {
        const resourceId = userOf(c);
        return eventStream(c.req.raw.signal, heartbeatMs, ({ send, close }) => {
          let sent: KnowledgeMap | undefined;
          let reading = false;
          let again = false;
          let timer: ReturnType<typeof setTimeout> | undefined;

          const read = async () => {
            if (reading) {
              again = true;
              return;
            }
            reading = true;
            try {
              do {
                again = false;
                const map = await source.map(resourceId);
                if (!sent) send('snapshot', { ...map, heartbeatMs });
                else {
                  const update = mapUpdate(sent, map);
                  if (update) send('update', update);
                }
                sent = map;
              } while (again);
            } catch (error) {
              // The page would go on showing an old map: end the feed, so it starts afresh.
              deps.onError?.(error);
              close();
            } finally {
              reading = false;
            }
          };

          // Listening before the first read, so nothing between the two is missed.
          const stopChanges = source.onChange(() => {
            timer ??= setTimeout(() => {
              timer = undefined;
              void read();
            }, SETTLE_MS);
          });
          void read();
          return () => {
            clearTimeout(timer);
            stopChanges();
          };
        });
      },
    }),
  ];
};
