// ──────────────────────────────────────────────────────────────────────────
// The knowledge map's routes (beads mastra-chat-kit-m7r.3 and .7), all as the signed-in user:
//
//   GET    /agent-controller/knowledge/map              the topics and agents, counted; a small
//                                                       map has every page and link they may read
//   GET    /agent-controller/knowledge/pages            some pages of a large map, most read first:
//                                                       all, or by ?topic= ?agent= ?with=
//                                                       ?group= ?by= ?since= ?look=; offset,
//                                                       limit, order=latest
//   GET    /agent-controller/knowledge/table            how many pages of each topic every agent of
//                                                       ?columns= or each of ?groups= has read;
//                                                       the same pages can be asked for
//   GET    /agent-controller/knowledge/find             the pages with the words of ?q=, and the
//                                                       ones only near in meaning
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
import type { MapColumns, MapScope } from '../lib/map-scope';
import type { MapLook } from '../lib/map-types';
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
const MAX_QUESTION = 1_000;

// biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
const jsonOf = async (c: any): Promise<Record<string, unknown>> => {
  const body = await c.req.json().catch(() => undefined);
  return body && typeof body === 'object' ? body : {};
};
const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;
const inRange = (n: number, from: number, to: number) =>
  Number.isInteger(n) && n >= from && n <= to;
const LOOKS: readonly MapLook[] = ['behind', 'shared', 'one', 'nobody'];
/** The most columns of a table: a screen has 12. */
const MAX_COLUMNS = 40;

/** The pages a request asks for; undefined when it can't be read. */
// biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
function scopeOf(c: any): MapScope | undefined {
  const text = (name: string): string | undefined => c.req.query(name);
  const [topicId, agentId, withId, group] = ['topic', 'agent', 'with', 'group'].map(text);
  const [groupsAfter, since] = ['groupsAfter', 'since'].map((name) => {
    const value = text(name);
    return value === undefined ? undefined : Number(value);
  });
  const by = text('by');
  const look = LOOKS.find((l) => l === text('look'));
  const most = Number.MAX_SAFE_INTEGER;
  if (
    !inRange(groupsAfter ?? 0, 0, most) ||
    !inRange(since ?? 0, 0, most) ||
    (by !== undefined && by !== 'agents' && by !== 'people') ||
    (withId !== undefined && agentId === undefined) ||
    (text('look') !== undefined && !look)
  ) {
    return undefined;
  }
  return {
    ...(topicId !== undefined ? { topicId } : {}),
    ...(agentId !== undefined ? { agentId } : {}),
    ...(withId !== undefined ? { withId } : {}),
    ...(group !== undefined ? { group } : {}),
    ...(groupsAfter !== undefined ? { groupsAfter } : {}),
    ...(by ? { writtenBy: by } : {}),
    ...(since !== undefined ? { since } : {}),
    ...(look ? { look } : {}),
  };
}

/** `?columns=` has agent ids, each encoded, with commas between them. */
// biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
function columnsOf(c: any): MapColumns | undefined {
  const [ids, count] = [c.req.query('columns'), c.req.query('groups')];
  if (ids !== undefined) {
    try {
      const agents: string[] = ids.split(',').map(decodeURIComponent);
      return agents.length > MAX_COLUMNS ? undefined : { agents };
    } catch {
      return undefined;
    }
  }
  const groups = Number(count ?? Number.NaN);
  return inRange(groups, 0, MAX_COLUMNS) ? { groups } : undefined;
}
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
        const scope = scopeOf(c);
        const offset = Number(c.req.query('offset') ?? 0);
        const limit = Number(c.req.query('limit') ?? MAX_LIST);
        const order = c.req.query('order');
        if (
          !scope ||
          !inRange(offset, 0, Number.MAX_SAFE_INTEGER) ||
          !inRange(limit, 1, MAX_LIST) ||
          (order !== undefined && (order !== 'latest' || scope.agentId === undefined))
        ) {
          return answer(c, BAD_REQUEST);
        }
        return c.json(
          await source.pages(userOf(c), {
            ...scope,
            offset,
            limit,
            ...(order ? { latest: true } : {}),
          }),
        );
      },
    }),
    registerApiRoute('/agent-controller/knowledge/table', {
      method: 'GET',
      handler: async (c) => {
        const [scope, columns] = [scopeOf(c), columnsOf(c)];
        if (!scope || !columns) return answer(c, BAD_REQUEST);
        return c.json(await source.table(userOf(c), scope, columns));
      },
    }),
    registerApiRoute('/agent-controller/knowledge/find', {
      method: 'GET',
      handler: async (c) => {
        const question = c.req.query('q') ?? '';
        if (question.length > MAX_QUESTION) return answer(c, BAD_REQUEST);
        return c.json(await source.search(userOf(c), question));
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
