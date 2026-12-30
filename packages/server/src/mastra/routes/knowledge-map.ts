// ──────────────────────────────────────────────────────────────────────────
// The knowledge map's routes (bead mastra-chat-kit-m7r.3), all read as the signed-in user:
//
//   GET /agent-controller/knowledge/map        every page, topic and link they may read
//   GET /agent-controller/knowledge/pages/:id  one page's text, notes, changes and opens
//   GET /agent-controller/knowledge/feed       the map as Server-Sent Events
//
// The feed sends a `snapshot` of the map, then an `update` with what changed, and a regular
// `heartbeat` (event-stream.ts). Mastra's change events carry ids only and don't say who may
// read the page, so each change reads the map again as this user and sends the difference.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import { type KnowledgeMap, type KnowledgeMapSource, mapUpdate } from '../lib/knowledge-map';
import { DEFAULT_HEARTBEAT_MS, eventStream } from './event-stream';
import { resourceIdOf } from './resource';

export type KnowledgeMapDeps = {
  source: KnowledgeMapSource;
  /** The one shared user's resource id, for a request without a signed-in user. */
  defaultResourceId: string;
  /** Heartbeat interval for the feed; 15 s by default. */
  heartbeatMs?: number;
  /** Told when a read of the map failed and the feed was closed. */
  onError?: (error: unknown) => void;
};

/** Changes this close together become one update: writing a page emits several. */
const SETTLE_MS = 100;

export const createKnowledgeMapRoutes = (deps: KnowledgeMapDeps | undefined) => {
  if (!deps) return [];
  const { source, defaultResourceId, heartbeatMs = DEFAULT_HEARTBEAT_MS } = deps;
  return [
    registerApiRoute('/agent-controller/knowledge/map', {
      method: 'GET',
      handler: async (c) => c.json(await source.map(resourceIdOf(c) ?? defaultResourceId)),
    }),
    registerApiRoute('/agent-controller/knowledge/pages/:id', {
      method: 'GET',
      handler: async (c) => {
        const details = await source.details(
          c.req.param('id') ?? '',
          resourceIdOf(c) ?? defaultResourceId,
        );
        // The same answer for a page that isn't there and one this user may not read.
        return details ? c.json(details) : c.json({ error: 'Page not found' }, 404);
      },
    }),
    registerApiRoute('/agent-controller/knowledge/feed', {
      method: 'GET',
      handler: async (c) => {
        const resourceId = resourceIdOf(c) ?? defaultResourceId;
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
