// Scopes Mastra's built-in AgentController routes (@mastra/server,
// /api/agent-controller/:controllerId/...) to the signed-in user.
//
// Checked against @mastra/server 1.91.0 (dist/agent-controller-*.js): the session routes
// authorize a thread against the SESSION's resource, not the caller's
// (`mapUserToResourceId`), and `POST /sessions` takes `sessionId` and `resourceId` from
// the body as given. So with only `server.auth`, any token holder can create a session
// on another user's resource, list that session's threads and post into it. This
// middleware closes that: a caller may only address their own sessions, and only the
// routes the web engine uses.
//
// Session ids follow the kit's scheme (lib/agent-controller.ts, lib/work-threads.ts):
// a user's Session is `<resourceId>`, a work thread's is `<resourceId>::work:<threadId>`.
// A resource id containing `::` could pose as another user's work session, so it is
// refused.
//
// `server.middleware` runs BEFORE the built-in routes authenticate (deployer 1.91 checks
// auth per route, inside registerRoutes), so the guard asks the server's own auth
// provider who the caller is: `authenticateToken` + `mapUserToResourceId`, the same two
// calls Mastra makes for the route. A token that fails here is left for the route to
// refuse with its own 401.

import { z } from 'zod';
import { readConnectorsOff } from '../lib/connectors-off';
import { isTimeZone } from '../lib/time-zone';
import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from './attachment-limits';

/** The slice of the Hono context the guard reads. */
export type GuardContext = {
  req: {
    method: string;
    path: string;
    raw: Request;
    header(name: string): string | undefined;
  };
  json(body: unknown, status: number): Response;
};

/** The parts of the server's auth provider (MastraJwtAuth) the guard calls. */
export type GuardAuth = {
  authenticateToken(token: string): Promise<unknown>;
  mapUserToResourceId?: ((user: never) => string | null | undefined) | undefined;
};

export type ControllerGuardOptions = {
  /** The key the controller is registered under in `new Mastra({ agentControllers })`. */
  controllerId: string;
  /** The resource a request without auth acts as (local dev, no JWT secret). */
  defaultResourceId: string;
  /** The server's auth provider; undefined when the server runs without auth. */
  auth?: GuardAuth | undefined;
  /** Models `POST .../model` may switch to. */
  modelAllowlist: ReadonlySet<string>;
  /** Modes `POST .../mode` may switch to. */
  modeIds: ReadonlySet<string>;
};

const SEP = '::work:';

/** Session routes the web engine uses, as `METHOD rest`, where rest follows the session id. */
const SESSION_ROUTES: ReadonlyArray<[method: string, rest: RegExp]> = [
  ['GET', /^$/],
  ['GET', /^\/stream$/],
  ['GET', /^\/(threads|goal|om|permissions)$/],
  ['GET', /^\/threads\/[^/]+\/messages$/],
  ['POST', /^\/(messages|steer|follow-up)$/],
  ['POST', /^\/(abort|tool-approval|tool-suspension|mode|model|thread|threads|goal)$/],
  ['PUT', /^\/goal$/],
  ['DELETE', /^\/goal$/],
  ['PUT', /^\/threads\/[^/]+$/],
  ['DELETE', /^\/threads\/[^/]+$/],
];

/** Controller-wide routes that are safe for any signed-in user. */
const CONTROLLER_ROUTES = new Set(['GET /models', 'GET /modes', 'GET /workspace']);

const base64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A file the built-in message routes accept, narrowed to what the composer may send. */
const file = z
  .object({
    // Raw base64 only: Mastra downloads a file given as a URL, so a URL here would let
    // a caller make the server fetch an internal address.
    data: z.string().regex(base64, { message: 'data must be base64' }),
    mediaType: z.enum(ATTACHMENT_MEDIA_TYPES),
    filename: z.string().max(255).optional(),
  })
  .refine((f) => Math.floor((f.data.length * 3) / 4) <= MAX_ATTACHMENT_BYTES + 2, {
    message: `a file may be at most ${MAX_ATTACHMENT_BYTES} bytes`,
  });

/**
 * The request-context fields a browser may set on a turn. Anything else is refused, so a
 * caller can't steer server-side switches the kit keeps in the request context.
 */
const turnContext = z
  .object({
    webSearch: z.boolean().optional(),
    timeZone: z
      .string()
      .refine((v) => isTimeZone(v), { message: 'unknown time zone' })
      .optional(),
    connectorsOff: z
      .array(z.string())
      .transform((v) => readConnectorsOff(v))
      .optional(),
  })
  .strict();

const messageBody = z.object({
  files: z.array(file).max(MAX_ATTACHMENTS).optional(),
  requestContext: turnContext.optional(),
});

const answerBody = z.object({ requestContext: turnContext.optional() });

/** The caller's resource id; null when the token doesn't verify (the route answers 401). */
async function callerOf(c: GuardContext, opts: ControllerGuardOptions): Promise<string | null> {
  if (!opts.auth) return opts.defaultResourceId;
  const token = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
  if (!token) return null;
  try {
    const user = await opts.auth.authenticateToken(token);
    if (!user) return null;
    const id = opts.auth.mapUserToResourceId?.(user as never);
    return typeof id === 'string' && id ? id : opts.defaultResourceId;
  } catch {
    return null;
  }
}

async function body(c: GuardContext): Promise<Record<string, unknown>> {
  try {
    // A clone, so the route still reads the body itself.
    const value = await c.req.raw.clone().json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Why the request is refused, or null to let it through. */
export async function checkControllerRequest(
  c: GuardContext,
  opts: ControllerGuardOptions,
): Promise<{ status: number; error: string } | null> {
  const prefix = `/api/agent-controller/${opts.controllerId}`;
  const { method, path } = c.req;
  if (path === '/api/agent-controller' || path === '/api/agent-controller/') return null;
  if (!path.startsWith(`${prefix}/`)) {
    // Another controller id: the kit registers only one.
    return { status: 404, error: 'Not found' };
  }
  const caller = await callerOf(c, opts);
  if (caller === null) return { status: 401, error: 'Unauthorized' };
  if (caller.includes('::')) return { status: 403, error: 'Invalid user id' };
  const rest = path.slice(prefix.length);

  if (CONTROLLER_ROUTES.has(`${method} ${rest}`)) return null;

  if (rest === '/sessions') {
    if (method !== 'POST') return { status: 404, error: 'Not found' };
    const b = await body(c);
    // Only the caller's own Session, on the caller's resource, on a thread the Session
    // picks itself. Work-thread sessions are opened by the server (lib/work-threads.ts).
    if (b.sessionId !== caller || (b.resourceId !== undefined && b.resourceId !== caller)) {
      return { status: 403, error: 'A session must belong to the signed-in user' };
    }
    if (b.threadId !== undefined) return { status: 400, error: 'threadId is not accepted' };
    return null;
  }

  const match = /^\/sessions\/([^/]+)(\/.*)?$/.exec(rest);
  if (!match) return { status: 404, error: 'Not found' };
  const sessionId = decodeURIComponent(match[1] ?? '');
  const sub = match[2] ?? '';
  if (sessionId !== caller && !sessionId.startsWith(`${caller}${SEP}`)) {
    // 404, as Mastra answers for a thread the caller can't see.
    return { status: 404, error: 'Not found' };
  }
  if (!SESSION_ROUTES.some(([m, re]) => m === method && re.test(sub))) {
    return { status: 404, error: 'Not found' };
  }

  if (method === 'POST' && /^\/(messages|steer|follow-up)$/.test(sub)) {
    const parsed = messageBody.safeParse(await body(c));
    if (!parsed.success)
      return { status: 400, error: parsed.error.issues[0]?.message ?? 'Bad request' };
  } else if (method === 'POST' && /^\/(tool-approval|tool-suspension)$/.test(sub)) {
    const parsed = answerBody.safeParse(await body(c));
    if (!parsed.success)
      return { status: 400, error: parsed.error.issues[0]?.message ?? 'Bad request' };
  } else if (method === 'POST' && sub === '/model') {
    const b = await body(c);
    if (typeof b.modelId !== 'string' || !opts.modelAllowlist.has(b.modelId)) {
      return { status: 400, error: 'That model is not available' };
    }
  } else if (method === 'POST' && sub === '/mode') {
    const b = await body(c);
    if (typeof b.modeId !== 'string' || !opts.modeIds.has(b.modeId)) {
      return { status: 400, error: 'That mode is not available' };
    }
  }
  return null;
}

/** `server.middleware` entry for the built-in controller routes. */
export function controllerGuard(opts: ControllerGuardOptions) {
  return {
    path: '/api/agent-controller/*',
    handler: async (c: GuardContext, next: () => Promise<void>) => {
      const refusal = await checkControllerRequest(c, opts);
      if (refusal) return c.json({ error: refusal.error }, refusal.status);
      await next();
    },
  };
}
