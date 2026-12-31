// ──────────────────────────────────────────────────────────────────────────
// The knowledge map's routes (beads mastra-chat-kit-m7r.3 and .7), all as the signed-in user:
//
//   GET    /agent-controller/knowledge/map              the topics and agents, counted; a small
//                                                       map has every page and link they may read
//   GET    /agent-controller/knowledge/pages            some pages of a large map, most read first:
//                                                       all, or by ?topic= ?agent= ?group=
//                                                       ?by= ?since=; offset, limit
//   GET    /agent-controller/knowledge/pages/:id        one page's text, notes, changes and opens
//   PATCH  /agent-controller/knowledge/pages/:id        its text, or the topic it is under
//   DELETE /agent-controller/knowledge/pages/:id
//   POST   /agent-controller/knowledge/pages/:id/notes  a note on it
//   GET    /agent-controller/knowledge/feed             the map as Server-Sent Events
//
// A change names the version the person read: 409 with `conflict` when the page changed since.
//
// The feed sends a `snapshot` of what /map answers, then an `update` with what changed, and a
// regular `heartbeat` (event-stream.ts). lib/knowledge-map.ts reads it all as this user.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import type { EditResult, KnowledgeEdits } from '../lib/knowledge-edits';
import { type KnowledgeMapSource, MAX_LIST } from '../lib/knowledge-map';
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
    registerApiRoute('/agent-controller/knowledge/pages', {
      method: 'GET',
      handler: async (c) => {
        const [topic, agent, group, by] = ['topic', 'agent', 'group', 'by'].map((k) =>
          c.req.query(k),
        );
        const number = (name: string) => {
          const text = c.req.query(name);
          return text === undefined ? undefined : Number(text);
        };
        const [groupsAfter, since] = [number('groupsAfter'), number('since')];
        const offset = Number(c.req.query('offset') ?? 0);
        const limit = Number(c.req.query('limit') ?? MAX_LIST);
        const inRange = (n: number, from: number, to: number) =>
          Number.isInteger(n) && n >= from && n <= to;
        const most = Number.MAX_SAFE_INTEGER;
        if (
          !inRange(offset, 0, most) ||
          !inRange(limit, 1, MAX_LIST) ||
          !inRange(groupsAfter ?? 0, 0, most) ||
          !inRange(since ?? 0, 0, most) ||
          (by !== undefined && by !== 'agents' && by !== 'people')
        ) {
          return answer(c, BAD_REQUEST);
        }
        return c.json(
          await source.pages(userOf(c), {
            offset,
            limit,
            ...(topic !== undefined ? { topicId: topic } : {}),
            ...(agent !== undefined ? { agentId: agent } : {}),
            ...(group !== undefined ? { group } : {}),
            ...(groupsAfter !== undefined ? { groupsAfter } : {}),
            ...(by ? { writtenBy: by } : {}),
            ...(since !== undefined ? { since } : {}),
          }),
        );
      },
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
        return eventStream(c.req.raw.signal, heartbeatMs, ({ send, close }) =>
          source.watch(resourceId, {
            start: (start) => send('snapshot', { ...start, heartbeatMs }),
            update: (update) => send('update', update),
            // The page would go on showing an old map: end the feed, so it starts afresh.
            failed: (error) => {
              deps.onError?.(error);
              close();
            },
          }),
        );
      },
    }),
  ];
};
