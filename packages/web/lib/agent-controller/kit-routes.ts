'use client';

// The kit's own routes the chat hook calls beside Mastra's built-in session routes
// (packages/server routes/controller.ts and routes/threads.ts), and the browser facts a
// turn carries.

type ControllerEvent = { type: string; [k: string]: unknown };

/**
 * The browser's IANA time zone (e.g. `America/New_York`), sent with each turn so the
 * agent knows today's date where the user is. Undefined if the runtime can't say.
 */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * An approval card's tool category ("Always allow") and the host's preview, which the
 * built-in stream doesn't carry. Undefined when the server can't say.
 */
export async function fetchApprovalInfo(
  toolName: unknown,
  args: unknown,
): Promise<{ category?: string | null; preview?: unknown } | undefined> {
  const res = await fetch('/api/agent-controller/approval-info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ toolName, args }),
  });
  if (!res.ok) return undefined;
  return (await res.json()) as { category?: string | null; preview?: unknown };
}

/** What a work thread waits on (`/threads/:id/pending`); empty for an ordinary thread. */
export type ThreadPending = {
  work?: boolean;
  running?: boolean;
  events?: ControllerEvent[];
  /** The controller mode the thread runs in (a specialist's, for a chat with one). */
  modeId?: string;
  /** A group thread's members, lead first, and who wrote each reply (message id → member). */
  members?: Array<{ id: string; name: string; modeId: string }>;
  speakers?: Record<string, string>;
};

/** A stored conversation's messages and what it waits on, fetched together. */
export async function loadThread(threadId: string) {
  const id = encodeURIComponent(threadId);
  const [res, pending] = await Promise.all([
    fetch(`/api/agent-controller/threads/${id}/messages`, { cache: 'no-store' }),
    fetch(`/api/agent-controller/threads/${id}/pending`, { cache: 'no-store' }).then(
      async (r) => (r.ok ? ((await r.json()) as ThreadPending) : {}),
      () => ({}) as ThreadPending,
    ),
  ]);
  const data = (await res.json()) as {
    messages?: Array<{ id: string; role: string; parts?: Array<{ type: string; text?: string }> }>;
  };
  return { data, pending };
}

/**
 * Branch a conversation at one of its messages (server routes/threads.ts, on Mastra's
 * `session.thread.branch`): the history up to and including that message is kept, and the
 * user's Session moves to the branch. Resolves to the branch's id; throws the server's
 * reason when it refuses (a run still going, a work thread).
 */
export async function branchThread(threadId: string, messageId: string): Promise<string> {
  const res = await fetch(`/api/agent-controller/threads/${encodeURIComponent(threadId)}/branch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messageId }),
  });
  const data = (await res.json().catch(() => ({}))) as { threadId?: string; error?: string };
  if (!res.ok || !data.threadId) throw new Error(data.error ?? `branch failed: ${res.status}`);
  return data.threadId;
}

/** One Knowledge search hit, as `/api/agent-controller/knowledge/search` returns it. */
export type KnowledgeHit = {
  pageId: string;
  name: string;
  description?: string;
  /** The start of the page body, or the matching note's text. */
  excerpt: string;
  /** In the user's own scope (something they asked the agent to keep), not the shared pages. */
  own: boolean;
  /** A note on the page matched, rather than the page itself. */
  note: boolean;
};

/**
 * Search Knowledge as the signed-in user: the shared pages and their own. Resolves to null
 * when the server has no Knowledge (the route isn't there), and throws on any other failure.
 */
export async function searchKnowledge(
  query: string,
  signal?: AbortSignal,
): Promise<KnowledgeHit[] | null> {
  const res = await fetch(`/api/agent-controller/knowledge/search?q=${encodeURIComponent(query)}`, {
    ...(signal ? { signal } : {}),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`knowledge search failed: ${res.status}`);
  return ((await res.json()) as { hits: KnowledgeHit[] }).hits;
}

/**
 * Start a group thread the person set up (server routes/threads.ts, work threads'
 * `startGroup`): two to six specialists by id, the first leading, and the first message.
 * Resolves to the new thread's id; throws the server's reason when it refuses.
 */
export async function startGroupThread(members: readonly string[], text: string): Promise<string> {
  const res = await fetch('/api/agent-controller/threads/group', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ members, text }),
  });
  const data = (await res.json().catch(() => ({}))) as { threadId?: string; error?: string };
  if (!res.ok || !data.threadId) throw new Error(data.error ?? `group failed: ${res.status}`);
  return data.threadId;
}
