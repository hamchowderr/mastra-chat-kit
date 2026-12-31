import { createHmac } from 'node:crypto';
import type { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { createHonoServer } from '@mastra/deployer/server';
import { createServerAuth } from '../../src/mastra/lib/auth';

const SECRET = 'test-jwt-secret-at-least-32-characters-long';

/** An HS256 JWT as the web proxy signs it; no `sub` is an operator's Studio token. */
export function token(sub?: string): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(sub ? { sub } : {})}`;
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
}

type Auth = ReturnType<typeof createServerAuth>;

/**
 * Mastra's production HTTP server (`createHonoServer`, what `mastra build` runs) with the
 * kit's auth, in process: real routing, middleware, body parsing and ownership checks.
 */
export async function httpServer(opts: {
  agents: Record<string, Agent>;
  middleware: (auth: Auth) => unknown[];
  signedIn?: boolean;
}) {
  const auth = createServerAuth(opts.signedIn === false ? undefined : SECRET);
  const mastra = new Mastra({
    agents: opts.agents,
    storage: new InMemoryStore(),
    logger: false,
    server: {
      ...(auth ? { auth } : {}),
      middleware: opts.middleware(auth) as never,
    },
  });
  const app = await createHonoServer(mastra, { tools: {} });
  return {
    mastra,
    /** One request as `user`; a FormData body is sent as a form, anything else as JSON. */
    async request(
      user: string | null | undefined,
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ): Promise<Response> {
      const form = body instanceof FormData;
      return app.request(`http://server.test${path}`, {
        method,
        headers: {
          ...(user === null || !auth ? {} : { authorization: `Bearer ${token(user)}` }),
          ...(body !== undefined && !form ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
      });
    },
  };
}
