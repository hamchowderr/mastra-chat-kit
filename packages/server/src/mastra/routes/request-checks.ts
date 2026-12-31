// What the two route guards share (controller-guard.ts, agent-guard.ts): who the caller
// is, and what a browser may put in a turn.

import { z } from 'zod';
import { readConnectorsOff } from '../lib/connectors-off';
import { isTimeZone } from '../lib/time-zone';
import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES } from './attachment-limits';

/** The slice of the Hono context a guard reads. */
export type GuardContext = {
  req: {
    method: string;
    path: string;
    raw: Request;
    header(name: string): string | undefined;
  };
  json(body: unknown, status: number): Response;
};

/** The parts of the server's auth provider (MastraJwtAuth) a guard calls. */
export type GuardAuth = {
  authenticateToken(token: string): Promise<unknown>;
  mapUserToResourceId?: ((user: never) => string | null | undefined) | undefined;
};

export type CallerOptions = {
  /** The resource a request without auth acts as (local dev, no JWT secret). */
  defaultResourceId: string;
  /** The server's auth provider; undefined when the server runs without auth. */
  auth?: GuardAuth | undefined;
};

export type Refusal = { status: number; error: string };

export type Caller = {
  /** The resource id the request acts as. */
  id: string;
  /** The token names a user (`sub`). The web proxy's always does; a Studio token needn't. */
  named: boolean;
};

/** Who is calling; null when the token is missing or doesn't verify. */
export async function callerOf(c: GuardContext, opts: CallerOptions): Promise<Caller | null> {
  if (!opts.auth) return { id: opts.defaultResourceId, named: false };
  const token = /^Bearer\s+(.+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
  if (!token) return null;
  try {
    const user = await opts.auth.authenticateToken(token);
    if (!user) return null;
    const id = opts.auth.mapUserToResourceId?.(user as never);
    const { sub } = user as { sub?: unknown };
    return {
      id: typeof id === 'string' && id ? id : opts.defaultResourceId,
      named: typeof sub === 'string' && sub.trim() !== '',
    };
  } catch {
    return null;
  }
}

/**
 * Mastra's routes also read their fields from a multipart form (deployer 1.91,
 * `getParams`), which `readBody` doesn't parse. Refuse one, or its fields would reach the
 * route unchecked.
 */
export function refuseForm(c: GuardContext): Refusal | null {
  return c.req.header('content-type')?.toLowerCase().includes('multipart/form-data')
    ? { status: 415, error: 'Send the body as JSON' }
    : null;
}

/** The JSON body, or `{}` when there is none. Reads a clone, so the route still can. */
export async function readBody(c: GuardContext): Promise<Record<string, unknown>> {
  try {
    const value = await c.req.raw.clone().json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const base64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The fields of a file, narrowed to what the composer may send. */
export const fileFields = {
  // Raw base64 only: Mastra downloads a file given as a URL, so a URL here would let
  // a caller make the server fetch an internal address.
  data: z
    .string()
    .regex(base64, { message: 'data must be base64' })
    .refine((data) => Math.floor((data.length * 3) / 4) <= MAX_ATTACHMENT_BYTES + 2, {
      message: `a file may be at most ${MAX_ATTACHMENT_BYTES} bytes`,
    }),
  mediaType: z.enum(ATTACHMENT_MEDIA_TYPES),
  filename: z.string().max(255).optional(),
};

/**
 * The request-context fields a browser may set on a turn. Anything else is refused, so a
 * caller can't steer server-side switches the kit keeps in the request context.
 */
export const turnContext = z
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

/** `value` checked against `schema`: the refusal, or null when it fits. */
export function refuseUnless(schema: z.ZodType, value: unknown): Refusal | null {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? null
    : { status: 400, error: parsed.error.issues[0]?.message ?? 'Bad request' };
}
