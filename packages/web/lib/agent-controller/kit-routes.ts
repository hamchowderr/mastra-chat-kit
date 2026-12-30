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
export type ThreadPending = { work?: boolean; running?: boolean; events?: ControllerEvent[] };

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
