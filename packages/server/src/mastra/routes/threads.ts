// ──────────────────────────────────────────────────────────────────────────
// Agent Controller conversation history (the sidebar). The controller persists its
// threads/messages to its own store (see lib/agent-controller.ts), so these read the
// live Session's thread domain directly — `session.thread.list()` /
// `listMessages()` / `delete()` — no Memory involved. Title/search fall back
// to the first user message (chat-app convention) until AI titling lands (698.11).
// ──────────────────────────────────────────────────────────────────────────

import type { Session } from '@mastra/core/agent-controller';
import { registerApiRoute } from '@mastra/core/server';
import {
  firstUserText,
  isShownMessage,
  searchSnippet,
  threadTitle,
  toUIMessage,
} from '../lib/thread-utils';
import {
  WORK_THREAD_KEY,
  type WorkThreadStatus,
  type WorkThreadTask,
  workThreadOf,
} from '../lib/work-thread-info';
import { resourceIdOf } from './resource';
import type { ChatServerDeps } from './types';

/**
 * Whether a thread belongs to this Session's user. `session.thread.list()` lists only
 * that resource's threads, so one user can never open, rename or delete another's.
 */
export async function ownsThread(session: Session, threadId: string): Promise<boolean> {
  return (await session.thread.list()).some((t) => t.id === threadId);
}

export const createThreadRoutes = (deps: ChatServerDeps) => [
  // List the controller's conversations (newest first) with a display title.
  registerApiRoute('/agent-controller/threads', {
    method: 'GET',
    handler: async (c) => {
      const session = await deps.getSession(resourceIdOf(c));
      const threads = await session.thread.list();
      const items: Array<{
        id: string;
        title: string;
        archived: boolean;
        createdAt: string;
        updatedAt: string;
        /** Work threads only (lib/work-threads.ts): the main chat it reports to, and how it is doing. */
        parentThreadId?: string;
        status?: WorkThreadStatus;
        /** Its progress checklist, its latest line, and whether the person resolved it. */
        tasks?: WorkThreadTask[];
        latest?: string;
        resolved?: boolean;
        /** The specialist doing the work, when the host offers several. */
        agent?: { id: string; name: string };
        /** The controller mode the chat runs in (Mastra's `currentModeId`): a specialist's
         * mode marks a chat with that specialist (lib/specialist-modes.ts). */
        modeId?: string;
        /** A group thread: the person and several specialists (lib/group-threads.ts). */
        group?: boolean;
        /** Its members, the lead first. */
        members?: ReadonlyArray<{ id: string; name: string }>;
      }> = [];
      for (const t of threads) {
        const explicitTitle = typeof t.title === 'string' ? t.title.trim() : '';
        // The user's turn is persisted with role "signal" (a data-user-message
        // part), which `firstUserMessages` (role "user") misses — scan the opening
        // messages for the first non-assistant text to use as the display title.
        let first = '';
        if (!explicitTitle) {
          first = firstUserText(await session.thread.listMessages({ threadId: t.id, limit: 8 }));
        }
        // Skip phantom empty threads (bound but never sent a message).
        if (!explicitTitle && !first) {
          continue;
        }
        const work = workThreadOf(t);
        const modeId = (t.metadata as Record<string, unknown> | undefined)?.currentModeId;
        items.push({
          id: t.id,
          title: threadTitle(t, first),
          archived: Boolean((t.metadata as Record<string, unknown> | undefined)?.archived),
          createdAt: new Date(t.createdAt).toISOString(),
          updatedAt: new Date(t.updatedAt).toISOString(),
          // A group thread speaks in several modes: it is tagged as a group instead.
          ...(work?.members
            ? { group: true, members: work.members }
            : typeof modeId === 'string'
              ? { modeId }
              : {}),
          ...(work
            ? {
                parentThreadId: work.parentThreadId,
                status: work.status,
                ...(work.tasks ? { tasks: work.tasks } : {}),
                ...(work.latest ? { latest: work.latest } : {}),
                ...(work.resolved ? { resolved: true } : {}),
                ...(work.agent ? { agent: work.agent } : {}),
              }
            : {}),
        });
      }
      items.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
      return c.json({ threads: items });
    },
  }),

  // Semantic search over the controller's conversations — matches message BODIES,
  // not just titles. Controller messages are already embedded into the vector
  // index by `createDefaultMemory`'s semanticRecall, so we embed the query and
  // query that same index. The user's turn is stored role="signal" but its text
  // is embedded with `content`, so it matches too.
  //
  // `deps.search` is optional: a consumer with no vector index gets an empty
  // result rather than a 500, so the sidebar still works.
  registerApiRoute('/agent-controller/threads/search', {
    method: 'GET',
    handler: async (c) => {
      const q = (c.req.query('q') ?? '').trim();
      if (q.length < 2 || !deps.search) {
        return c.json({ threads: [] });
      }
      const embedding = await deps.search.embed(q);
      const hits = await deps.search.query(embedding, 24, resourceIdOf(c));
      // Best (highest-ranked) hit per thread → snippet from the matched message.
      const seen = new Map<string, { snippet: string; score: number }>();
      for (const h of hits) {
        // biome-ignore lint/suspicious/noExplicitAny: vector metadata
        const md = (h.metadata ?? {}) as any;
        const tid = md.thread_id as string | undefined;
        if (tid && !seen.has(tid)) {
          seen.set(tid, {
            snippet: searchSnippet(String(md.content ?? ''), q),
            score: h.score ?? 0,
          });
        }
      }
      if (seen.size === 0) {
        return c.json({ threads: [] });
      }
      // Resolve display titles for the matched threads from the controller's own
      // thread list (explicit title → first non-assistant message). Only threads
      // that still exist are returned.
      const session = await deps.getSession(resourceIdOf(c));
      const threads = await session.thread.list();
      const byId = new Map(threads.map((t) => [t.id, t]));
      const matchedIds = [...seen.keys()].filter((id) => byId.has(id));
      const results = await Promise.all(
        matchedIds.map(async (id) => {
          const t = byId.get(id);
          let first = '';
          const explicit = typeof t?.title === 'string' ? t.title.trim() : '';
          if (!explicit) {
            // No stored title yet — derive one from the first non-assistant turn
            // (the user's role="signal" message), same as /agent-controller/threads.
            first = firstUserText(await session.thread.listMessages({ threadId: id, limit: 8 }));
          }
          return {
            id,
            title: threadTitle(t, first),
            snippet: seen.get(id)?.snippet ?? '',
            score: seen.get(id)?.score ?? 0,
          };
        }),
      );
      results.sort((a, b) => b.score - a.score);
      return c.json({ threads: results });
    },
  }),

  // Load one controller conversation's messages as v6 UIMessages (text-only
  // restore — richer parts rehydrate on the live stream when the conversation
  // continues).
  registerApiRoute('/agent-controller/threads/:id/messages', {
    method: 'GET',
    handler: async (c) => {
      const session = await deps.getSession(resourceIdOf(c));
      if (!(await ownsThread(session, c.req.param('id')))) {
        return c.json({ error: 'not found' }, 404);
      }
      const messages = await session.thread.listMessages({ threadId: c.req.param('id') });
      return c.json({ messages: messages.filter(isShownMessage).map(toUIMessage) });
    },
  }),

  // Delete a controller conversation (hard delete; clears the binding if active), with the
  // work threads it started. Refused while any of them is working or waiting for the user, so
  // no run is left writing into, or parked on, a thread that is gone.
  registerApiRoute('/agent-controller/threads/:id', {
    method: 'DELETE',
    handler: async (c) => {
      const id = c.req.param('id');
      const session = await deps.getSession(resourceIdOf(c));
      const threads = await session.thread.list();
      const own = threads.find((t) => t.id === id);
      if (!own) {
        return c.json({ error: 'not found' }, 404);
      }
      // A work thread is deleted with the chat that started it, never on its own.
      if (workThreadOf(own)) {
        return c.json({ error: 'delete the chat that started this thread' }, 409);
      }
      const started = threads.filter((t) => workThreadOf(t)?.parentThreadId === id);
      const status = (t: (typeof threads)[number]) => workThreadOf(t)?.status;
      if (started.some((t) => status(t) === 'working' || status(t) === 'needs_you')) {
        return c.json({ error: 'a thread in this chat is still working or waiting for you' }, 409);
      }
      for (const t of started) {
        await session.thread.delete({ threadId: t.id });
      }
      await session.thread.delete({ threadId: id });
      return c.json({ ok: true });
    },
  }),

  // Branch a conversation at one of its messages: Mastra's shared-history branch
  // (`session.thread.branch`, Memory.branchThread), which keeps the history up to and
  // including that message, stores only what follows, and binds the user's Session to the
  // branch. The browser then opens it. Mastra's built-in controller routes have clone but no
  // branch, so this is the kit's.
  // A group thread the person sets up: two to six specialists and a first message
  // (lib/group-threads.ts). Body: { members: string[], text }. It reports to the chat the
  // person's Session is on, made now when there is none. Answers { threadId, title, status }.
  ...(deps.startGroup
    ? [
        registerApiRoute('/agent-controller/threads/group', {
          method: 'POST',
          handler: async (c) => {
            const startGroup = deps.startGroup;
            if (!startGroup) return c.json({ error: 'not found' }, 404);
            const body = await c.req
              .json<{ members?: unknown; text?: unknown }>()
              .catch(() => ({}) as { members?: unknown; text?: unknown });
            const members = Array.isArray(body.members)
              ? body.members.filter((m): m is string => typeof m === 'string')
              : [];
            if (typeof body.text !== 'string' || !body.text.trim()) {
              return c.json({ error: 'text is required' }, 400);
            }
            const session = await deps.getSession(resourceIdOf(c));
            try {
              const parentThreadId = await session.thread.ensureId();
              const started = await startGroup({
                resourceId: session.identity.getResourceId(),
                parentThreadId,
                memberIds: members,
                text: body.text,
              });
              return c.json(started);
            } catch (err) {
              return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
            }
          },
        }),
      ]
    : []),

  registerApiRoute('/agent-controller/threads/:id/branch', {
    method: 'POST',
    handler: async (c) => {
      const id = c.req.param('id');
      const session = await deps.getSession(resourceIdOf(c));
      const source = (await session.thread.list()).find((t) => t.id === id);
      if (!source) return c.json({ error: 'not found' }, 404);
      // A work thread belongs to the chat that started it; it is not branched on its own.
      if (workThreadOf(source)) {
        return c.json({ error: "a work thread can't be branched" }, 409);
      }
      const body = await c.req
        .json<{ messageId?: unknown; title?: unknown }>()
        .catch(() => ({}) as { messageId?: unknown; title?: unknown });
      if (typeof body.messageId !== 'string' || !body.messageId) {
        return c.json({ error: 'messageId is required' }, 400);
      }
      const state = session.displayState.get();
      if (state.isRunning || state.pendingApprovals.size > 0 || state.pendingSuspensions.size > 0) {
        return c.json({ error: 'wait for the answer to finish before branching' }, 409);
      }
      const named = typeof body.title === 'string' ? body.title.trim() : '';
      const sourceTitle = typeof source.title === 'string' ? source.title.trim() : '';
      try {
        const { thread, branch } = await session.thread.branch({
          sourceThreadId: id,
          branchPointMessageId: body.messageId,
          title: named || (sourceTitle ? `${sourceTitle} (branch)` : 'Branch'),
        });
        return c.json({ threadId: thread.id, title: thread.title, branch });
      } catch (err) {
        // A message that isn't in this conversation, or a store without branching.
        return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    },
  }),

  // Archive/unarchive or rename a controller conversation. The AgentController's
  // public `session.thread.rename`/metadata are ACTIVE-thread scoped, but the
  // controller's threads now live in the shared store, so the Memory can update any
  // thread by id (same table). The Mastra instance comes off the Hono context
  // (`CustomRouteVariables`) rather than an import — importing it from index.ts
  // would be circular, since index.ts imports these routes.
  registerApiRoute('/agent-controller/threads/:id', {
    method: 'PATCH',
    handler: async (c) => {
      const id = c.req.param('id');
      const session = await deps.getSession(resourceIdOf(c));
      if (!(await ownsThread(session, id))) {
        return c.json({ error: 'not found' }, 404);
      }
      const body = await c.req.json<{ archived?: boolean; title?: string; resolved?: boolean }>();
      const memory = await c.get('mastra').getAgent(deps.agentId).getMemory();
      if (!memory) {
        return c.json({ error: 'memory not configured' }, 500);
      }
      const thread = await memory.getThreadById({ threadId: id });
      if (!thread) {
        return c.json({ error: 'not found' }, 404);
      }
      // Metadata changes go through the store's per-thread update, so a work thread's own
      // saves (its status, its checklist) made meanwhile are never written over.
      let refused: string | undefined;
      if (typeof body.archived === 'boolean' || typeof body.resolved === 'boolean') {
        const store = await c.get('mastra').getStorage()?.getStore('memory');
        if (!store) return c.json({ error: 'memory not configured' }, 500);
        await store.updateThreadMetadata({
          id,
          update: (fresh) => {
            const change: Record<string, unknown> = {};
            if (typeof body.archived === 'boolean') change.archived = body.archived;
            const work = workThreadOf(fresh);
            if (typeof body.resolved === 'boolean' && work) {
              if (body.resolved && (work.status === 'working' || work.status === 'needs_you')) {
                refused = "a thread that is working or waiting on you can't be resolved";
              } else {
                // Resolving files a work thread under Resolved; a new run in it reopens it.
                const raw = {
                  ...((fresh.metadata as Record<string, unknown>)[WORK_THREAD_KEY] as object),
                } as Record<string, unknown>;
                if (body.resolved) raw.resolved = true;
                else delete raw.resolved;
                change[WORK_THREAD_KEY] = raw;
              }
            }
            return Object.keys(change).length ? change : undefined;
          },
        });
      }
      if (refused) return c.json({ error: refused }, 409);
      if (typeof body.title === 'string' && body.title.trim()) {
        const current = await memory.getThreadById({ threadId: id });
        await memory.updateThread({
          id,
          title: body.title.trim(),
          metadata: { ...(current?.metadata as Record<string, unknown> | undefined) },
        });
      }
      return c.json({ ok: true });
    },
  }),
];
