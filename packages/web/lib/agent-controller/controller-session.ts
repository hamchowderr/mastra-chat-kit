'use client';

// The browser's side of Mastra's built-in AgentController routes, through
// @mastra/client-js (reference: @mastra/client-js dist/docs/references/
// reference-client-js-agent-controller.md, checked against 1.66.1).
//
// Requests go to the same-origin proxy at /api/mastra (app/api/mastra/[...path]), which
// signs them for the signed-in user. The browser calls its own Session `me` and a work
// thread's `me::work:<threadId>`; the proxy puts the user id in their place.

import { MastraClient, MastraClientError } from '@mastra/client-js';

/** One session client (the class itself isn't exported from the package root). */
export type AgentControllerSession = ReturnType<
  ReturnType<MastraClient['getAgentController']>['session']
>;

/** The key the server registers its controller under (`agentControllers: { chat }`). */
export const CONTROLLER_ID = 'chat';

/** The browser's name for its own Session (the proxy swaps in the user id). */
export const SELF_SESSION = 'me';

/** The Session a work thread runs on (lib/work-threads.ts `workSessionId`). */
export const workSession = (threadId: string) => `${SELF_SESSION}::work:${threadId}`;

let client: MastraClient | null = null;

/** The controller on the same-origin proxy, its client made on first use (it needs `window`). */
export function chatController() {
  client ??= new MastraClient({
    baseUrl: window.location.origin,
    apiPrefix: '/api/mastra',
    credentials: 'same-origin',
  });
  return client.getAgentController(CONTROLLER_ID);
}

/** One Session on the controller. */
export function controllerSession(sessionId: string): AgentControllerSession {
  return chatController().session(sessionId);
}

/**
 * Why a request failed, in words for the chat: the server's own `{ error }` message when
 * it sent one (a 400 says what was wrong with the message), else the error's.
 */
export function failureReason(err: unknown): string {
  if (err instanceof MastraClientError) {
    const body = err.body as { error?: unknown } | undefined;
    if (typeof body?.error === 'string' && body.error) return body.error;
    return `request failed: ${err.status}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** A composer attachment (FileUIPart with a data URL) as the built-in routes take it. */
export function toMessageFile(file: { url: string; mediaType: string; filename?: string }) {
  const comma = file.url.indexOf(',');
  return {
    data: comma === -1 ? file.url : file.url.slice(comma + 1),
    mediaType: file.mediaType,
    ...(file.filename ? { filename: file.filename } : {}),
  };
}

/**
 * The request context a turn carries: the composer's web-search toggle, the browser's
 * time zone (today's date, server lib/turn-context.ts) and the connectors the person
 * turned off. The server refuses any other key (routes/controller-guard.ts).
 */
export function turnContext(fields: {
  webSearch?: boolean | undefined;
  timeZone?: string | undefined;
  connectorsOff?: unknown;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (fields.webSearch !== undefined) out.webSearch = fields.webSearch;
  if (fields.timeZone) out.timeZone = fields.timeZone;
  if (Array.isArray(fields.connectorsOff)) {
    out.connectorsOff = fields.connectorsOff.filter((c): c is string => typeof c === 'string');
  }
  return out;
}

/** Why the server didn't take an approval or an answer (`{ ok: false, reason }`), in words. */
export function notTakenReason(reason: string | undefined): string {
  switch (reason) {
    case 'aborting':
      return 'The run is stopping, so it can no longer take that answer.';
    case 'no_pending_suspension':
      return 'That question is no longer open.';
    default:
      // not_pending, stale_tool_call: the gate was answered, or its run ended.
      return 'That approval is no longer waiting for an answer.';
  }
}
