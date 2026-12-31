import { vi } from 'vitest';

/**
 * A fake of the same-origin /api routes the engine calls, for skin tests.
 *
 * Mastra's built-in session routes (through @mastra/client-js at /api/mastra) are
 * recorded under a short name, `<session>/<route>` (e.g. `me/messages`,
 * `me::work:t1/tool-approval`); the kit's own /api routes under their URL. A session's
 * `/stream` stays open: a message plays back `stream` on it, an answered question
 * `answer`. Every call is kept in `calls` with its parsed body.
 */

type Event = { type: string; [k: string]: unknown };
export type Thread = {
  id: string;
  title: string;
  archived?: boolean;
  /** A work thread's main chat and status (`start_thread`). */
  parentThreadId?: string;
  status?: string;
  /** Its checklist, latest line and whether it is resolved, as the list returns them. */
  tasks?: Array<{ content: string; status: string }>;
  latest?: string;
  resolved?: boolean;
  agent?: { id: string; name: string };
};

const MASTRA = /^(?:https?:\/\/[^/]+)?\/api\/mastra\/agent-controller\/chat\/(.*?)(?:\?.*)?$/;

export function fakeController({
  stream = [],
  answer = [{ type: 'agent_end' }],
  threads = [],
  files = {},
  messages = {},
  approve = () => Response.json({ ok: true }),
  suspension,
  pending = {},
  send,
  onStream,
}: {
  /** Called as a session's stream opens; its events play on that stream. */
  onStream?: (session: string) => Event[] | undefined;
  /** What one message POST answers instead of taking it (a refusal, say). */
  send?: () => Response | Promise<Response>;
  /** The events one message plays back, or per message (counted from 0). */
  stream?: Event[] | ((n: number) => Event[]);
  /** The events one /answer call (a resumed run) plays back. */
  answer?: Event[];
  threads?: Thread[];
  /** Workspace files by path (a submitted plan is read from one). */
  files?: Record<string, string>;
  /** A thread's stored messages, by thread id, for openThread. */
  messages?: Record<string, Array<{ id: string; role: string; parts: unknown[] }>>;
  /** What one /approve call answers. Default `{ ok: true }` (the gate took the decision). */
  approve?: () => Response;
  /** What one answer to a question answers instead of taking it (a refusal, say). */
  suspension?: () => Response;
  /** What a work thread waits on, by thread id, for `/threads/:id/pending`. */
  pending?: Record<
    string,
    {
      work?: boolean;
      running: boolean;
      events: Event[];
      members?: Array<{ id: string; name: string; modeId: string }>;
      speakers?: Record<string, string>;
    }
  >;
} = {}) {
  const calls: { url: string; body?: Record<string, unknown> }[] = [];
  // The open event stream of each session, by session id.
  const streams = new Map<string, ReadableStreamDefaultController<Uint8Array>>();
  const play = (session: string, events: Event[]) =>
    setTimeout(() => {
      const out = streams.get(session);
      for (const e of events) {
        try {
          out?.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          // The view stopped listening.
        }
      }
    }, 0);
  let threadSeq = 0;
  let messageSeq = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const route = MASTRA.exec(raw)?.[1];
      const url = route ? decodeURIComponent(route.replace(/^sessions\/?/, '')) || 'sessions' : raw;
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (route !== undefined) {
        const [session = '', ...rest] = url.split('/');
        const sub = rest.join('/');
        if (url === 'sessions') {
          return Response.json({ controllerId: 'chat', sessionId: 'me', resourceId: 'me' });
        }
        if (sub === 'stream') {
          const first = onStream?.(session);
          if (first) play(session, first);
          return new Response(
            new ReadableStream<Uint8Array>({
              start(c) {
                streams.set(session, c);
              },
            }),
            { headers: { 'content-type': 'text/event-stream' } },
          );
        }
        if (sub === 'messages') {
          if (send) return send();
          play(session, typeof stream === 'function' ? stream(messageSeq++) : stream);
          return Response.json({ ok: true });
        }
        if (sub === 'tool-suspension') {
          if (suspension) return suspension();
          play(session, answer);
          return Response.json({ ok: true });
        }
        if (sub === 'tool-approval') return approve();
        if (sub === 'threads') return Response.json({ id: `t-new-${++threadSeq}` });
        if (sub === 'goal') return Response.json({ goal: null });
        if (sub === 'om') return Response.json({ record: null });
        return Response.json({ ok: true });
      }
      if (url === '/api/agent-controller/threads') {
        return Response.json({
          threads: threads.map((t) => ({
            archived: false,
            createdAt: '2026-10-04T00:00:00Z',
            updatedAt: '2026-10-04T00:00:00Z',
            ...t,
          })),
        });
      }
      const waits = url.match(/^\/api\/agent-controller\/threads\/([^/]+)\/pending/);
      if (waits) {
        return Response.json(
          pending[decodeURIComponent(waits[1])] ?? { running: false, events: [] },
        );
      }
      const branch = url.match(/^\/api\/agent-controller\/threads\/([^/]+)\/branch/);
      if (branch) return Response.json({ threadId: `${decodeURIComponent(branch[1])}-branch` });
      const thread = url.match(/^\/api\/agent-controller\/threads\/([^/]+)\/messages/);
      if (thread) return Response.json({ messages: messages[decodeURIComponent(thread[1])] ?? [] });
      if (url.startsWith('/api/workspace/file?')) {
        const path = new URL(url, 'http://x').searchParams.get('path') ?? '';
        return path in files
          ? Response.json({ content: files[path] })
          : new Response('not found', { status: 404 });
      }
      return Response.json({});
    }),
  );
  /** `play` puts events on a session's open stream. */
  return { calls, play, sent: (url: string) => calls.filter((c) => c.url === url) };
}

/** An assistant message carrying one tool call, as the controller streams it. */
export const toolCallMessage = (id: string, name: string, args: unknown): Event => ({
  type: 'message_end',
  message: { id: `m-${id}`, role: 'assistant', content: [{ type: 'tool_call', id, name, args }] },
});
