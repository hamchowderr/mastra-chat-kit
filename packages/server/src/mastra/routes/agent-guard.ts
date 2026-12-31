// Opens Mastra's own agent routes (@mastra/server, /api/agents/:agentId/...) to a chat in
// the browser, for the agents listed in index.ts and nothing else.
//
// Checked against @mastra/server 1.91.0 (dist/agents-*.js). The routes take a run's whole
// configuration from the request: `ifIdle.streamOptions` carries instructions, tool sets,
// `requireToolApproval`, provider options and the request context. `POST /stream` and
// `/resume-stream` do the same, and `POST .../tools/:toolId/execute` runs a tool with no
// agent and no approval. This guard lets through only the routes a chat uses, only the
// fields listed below, and only for the caller's own conversations.
//
// Who it applies to:
// - With MASTRA_JWT_SECRET, every token that names a user (`sub`). The web proxy's always
//   does. A token without one was made by an operator holding the secret (Studio) and
//   keeps the full routes.
// - Without it the server is open to whoever reaches it (local dev), so only requests the
//   web proxy marks with PROXY_HEADER are checked, and Studio works as before.
//
// Whether a thread is the caller's is Mastra's own check: with auth, the routes ignore the
// body's resource id and use the token's (`getEffectiveResourceId`), and refuse another
// user's thread with 403.
//
// A tool's own `requireApproval: true` is what makes it wait. The guard refuses
// `requireToolApproval` as an unlisted field, but the tool waits even when it is sent.

import { z } from 'zod';
import { RUN_USER_KEY } from '../lib/run-user';
import { MAX_ATTACHMENTS } from './attachment-limits';
import {
  type Caller,
  type CallerOptions,
  callerOf,
  fileFields,
  type GuardContext,
  type Refusal,
  readBody,
  refuseForm,
  refuseUnless,
  turnContext,
} from './request-checks';

/** Set by the web proxy (packages/web/lib/controller-proxy.ts) on every agent request. */
export const PROXY_HEADER = 'x-chat-kit-proxy';

export type AgentGuardOptions = CallerOptions & {
  /** The agents a chat may talk to, by the key they have in `new Mastra({ agents })`. */
  agentIds: ReadonlySet<string>;
  /** Models a turn may ask for. */
  modelAllowlist: ReadonlySet<string>;
};

type HandlerContext = GuardContext & {
  get(key: 'requestContext'): { set(key: string, value: unknown): void } | undefined;
};

const NOT_FOUND: Refusal = { status: 404, error: 'Not found' };

const id = z.string().min(1).max(255);

const part = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }).strict(),
  z.object({ type: z.literal('file'), ...fileFields }).strict(),
]);

const contents = z.union([
  z.string(),
  z
    .array(part)
    .refine((parts) => parts.filter((p) => p.type === 'file').length <= MAX_ATTACHMENTS, {
      message: `a message may have at most ${MAX_ATTACHMENTS} files`,
    }),
]);

/** What each route may carry, for this caller. Every object is strict: no other field. */
function schemas(caller: string, models: ReadonlySet<string>) {
  const thread = {
    resourceId: z.literal(caller, { message: 'A conversation must belong to the signed-in user' }),
    threadId: id,
  };
  const streamOptions = z
    .object({
      model: z
        .string()
        .refine((m) => models.has(m), { message: 'That model is not available' })
        .optional(),
      requestContext: turnContext.optional(),
    })
    .strict();
  const message = z
    .object({
      ...thread,
      message: contents,
      ifIdle: z.object({ streamOptions: streamOptions.optional() }).strict().optional(),
    })
    .strict();
  return new Map<string, z.ZodType>([
    ['POST /send-message', message],
    ['POST /queue-message', message],
    [
      'POST /threads/subscribe',
      z
        .object({
          ...thread,
          withRunStatus: z.boolean().optional(),
          withInitialHistory: z
            .union([
              z.boolean(),
              z.object({ perPage: z.number().int().positive().max(200).optional() }).strict(),
            ])
            .optional(),
        })
        .strict(),
    ],
    [
      'POST /threads/abort',
      z
        .object({
          ...thread,
          clearPendingSignals: z.boolean().optional(),
          expectedRunId: id.optional(),
        })
        .strict(),
    ],
    [
      // Approves or declines a tool call, and answers a question (`resumeData`).
      'POST /send-tool-approval',
      z
        .object({
          ...thread,
          toolCallId: id,
          approved: z.boolean(),
          resumeData: z
            .union([z.string(), z.array(z.string()), z.object({ reason: z.string() }).strict()])
            .optional(),
          streamOptions: streamOptions.optional(),
        })
        .strict(),
    ],
    [
      // What still waits for the user, after a reload or a server restart.
      'GET /suspended-runs',
      z.object({ ...thread, page: z.string().optional(), perPage: z.string().optional() }).strict(),
    ],
  ]);
}

/** Why `caller`'s request is refused, or null to let it through. */
export async function checkAgentRequest(
  c: GuardContext,
  opts: AgentGuardOptions,
  caller: Caller,
): Promise<Refusal | null> {
  const checked = opts.auth ? caller.named : c.req.header(PROXY_HEADER) !== undefined;
  if (!checked) return null;

  const { method, path } = c.req;
  const [, agentId, rest] = /^\/api\/agents\/([^/]+)(\/.+)$/.exec(path) ?? [];
  if (!agentId || !opts.agentIds.has(agentId)) return NOT_FOUND;
  const schema = schemas(caller.id, opts.modelAllowlist).get(`${method} ${rest}`);
  if (!schema) return NOT_FOUND;

  // Mastra merges the address's query into the route's fields, so a POST may have none.
  const query = [...new URL(c.req.raw.url).searchParams];
  if (method === 'GET') {
    const fields = Object.fromEntries(query);
    return Object.keys(fields).length === query.length
      ? refuseUnless(schema, fields)
      : { status: 400, error: 'Send each field once' };
  }
  if (query.length) return { status: 400, error: 'Send the fields in the body' };
  return refuseForm(c) ?? refuseUnless(schema, await readBody(c));
}

/**
 * `server.middleware` entries for the agent routes, and for `/api/tools/*`, which runs a
 * tool directly.
 */
export function agentGuard(opts: AgentGuardOptions) {
  const handler = async (c: HandlerContext, next: () => Promise<void>) => {
    const caller = await callerOf(c, opts);
    if (!caller) return c.json({ error: 'Unauthorized' }, 401);
    const refusal = await checkAgentRequest(c, opts, caller);
    if (refusal) return c.json({ error: refusal.error }, refusal.status);
    c.get('requestContext')?.set(RUN_USER_KEY, caller.id);
    await next();
  };
  return [
    { path: '/api/agents/*', handler },
    { path: '/api/tools/*', handler },
  ];
}
