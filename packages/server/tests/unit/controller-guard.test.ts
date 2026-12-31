import { describe, expect, it } from 'vitest';
import {
  type ControllerGuardOptions,
  checkControllerRequest,
} from '../../src/mastra/routes/controller-guard';
import type { GuardContext } from '../../src/mastra/routes/request-checks';

const P = '/api/agent-controller/chat';

// A stand-in for MastraJwtAuth: the token IS the user's sub, and "bad" fails to verify.
const auth = {
  authenticateToken: async (token: string) => (token === 'bad' ? null : { sub: token }),
  mapUserToResourceId: (user: { sub: string }) => user.sub,
};

const opts: ControllerGuardOptions = {
  controllerId: 'chat',
  defaultResourceId: 'shared',
  auth,
  modelAllowlist: new Set(['anthropic/claude-haiku-4-5']),
  modeIds: new Set(['chat', 'plan']),
};

function ctx(method: string, path: string, body?: unknown, token: string | null = 'alice') {
  const raw = new Request(`http://x${path}`, {
    method,
    ...(body === undefined || method === 'GET'
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  });
  return {
    req: {
      method,
      path,
      raw,
      header: (name: string) => (name === 'authorization' && token ? `Bearer ${token}` : undefined),
    },
    json: (b: unknown, status: number) => Response.json(b, { status }),
  } satisfies GuardContext;
}

const check = (c: GuardContext, o = opts) => checkControllerRequest(c, o);

describe('controller guard', () => {
  it('lets a user create and use their own session', async () => {
    expect(
      await check(ctx('POST', `${P}/sessions`, { sessionId: 'alice', resourceId: 'alice' })),
    ).toBeNull();
    expect(await check(ctx('GET', `${P}/sessions/alice/stream`))).toBeNull();
    expect(await check(ctx('POST', `${P}/sessions/alice/messages`, { message: 'hi' }))).toBeNull();
    expect(await check(ctx('GET', `${P}/sessions/alice::work:t1/threads`))).toBeNull();
  });

  it("refuses another user's session, and sessions on another resource", async () => {
    expect(await check(ctx('GET', `${P}/sessions/bob/threads`))).toMatchObject({ status: 404 });
    expect(await check(ctx('POST', `${P}/sessions/bob/messages`, { message: 'hi' }))).toMatchObject(
      { status: 404 },
    );
    expect(await check(ctx('GET', `${P}/sessions/bob::work:t1/threads`))).toMatchObject({
      status: 404,
    });
    expect(
      await check(ctx('POST', `${P}/sessions`, { sessionId: 'alice', resourceId: 'bob' })),
    ).toMatchObject({ status: 403 });
    expect(
      await check(ctx('POST', `${P}/sessions`, { sessionId: 'bob', resourceId: 'alice' })),
    ).toMatchObject({ status: 403 });
    expect(
      await check(ctx('POST', `${P}/sessions`, { sessionId: 'alice', threadId: 't-of-bob' })),
    ).toMatchObject({ status: 400 });
  });

  it('refuses a user id that could pose as a work session', async () => {
    expect(
      await check(ctx('GET', `${P}/sessions/bob::work:t1/threads`, undefined, 'bob::work:t1')),
    ).toMatchObject({ status: 403 });
  });

  it('answers 401 for a missing or bad token, and uses the shared user without auth', async () => {
    expect(await check(ctx('GET', `${P}/sessions/alice`, undefined, null))).toMatchObject({
      status: 401,
    });
    expect(await check(ctx('GET', `${P}/sessions/alice`, undefined, 'bad'))).toMatchObject({
      status: 401,
    });
    const open = { ...opts, auth: undefined };
    expect(await check(ctx('GET', `${P}/sessions/shared`, undefined, null), open)).toBeNull();
    expect(await check(ctx('GET', `${P}/sessions/alice`, undefined, null), open)).toMatchObject({
      status: 404,
    });
  });

  it('allows only the routes the web engine uses', async () => {
    for (const [method, path] of [
      ['GET', `${P}/active-runs`],
      ['POST', `${P}/sessions/alice/resource`],
      ['GET', `${P}/sessions/alice/resources`],
      ['PUT', `${P}/sessions/alice/state`],
      ['PUT', `${P}/sessions/alice/permissions/category`],
      ['POST', `${P}/sessions/alice/notifications`],
      ['POST', `${P}/sessions/alice/threads/t1/owner`],
      ['POST', `${P}/sessions/alice/threads/clone`],
      ['GET', '/api/agent-controller/other/models'],
    ] as const) {
      expect(await check(ctx(method, path, {})), `${method} ${path}`).toMatchObject({
        status: 404,
      });
    }
    expect(await check(ctx('GET', `${P}/models`))).toBeNull();
    expect(await check(ctx('GET', '/api/agent-controller'))).toBeNull();
  });

  it('checks attachments and the request context of a turn', async () => {
    const send = (body: unknown) => check(ctx('POST', `${P}/sessions/alice/messages`, body));
    expect(
      await send({ message: 'x', files: [{ data: 'aGk=', mediaType: 'image/png' }] }),
    ).toBeNull();
    expect(
      await send({
        message: 'x',
        files: [{ data: 'http://169.254.169.254/', mediaType: 'image/png' }],
      }),
    ).toMatchObject({ status: 400 });
    expect(
      await send({ message: 'x', files: [{ data: 'aGk=', mediaType: 'application/x-sh' }] }),
    ).toMatchObject({ status: 400 });
    expect(
      await send({ message: 'x', requestContext: { webSearch: true, timeZone: 'Europe/Paris' } }),
    ).toBeNull();
    // A zone the browser can't name is refused, so the clock never reads a made-up one.
    expect(
      await send({ message: 'x', requestContext: { timeZone: 'Mars/Olympus_Mons' } }),
    ).toMatchObject({ status: 400 });
    expect(
      await send({ message: 'x', requestContext: { connectorsOff: ['gmail', 'Bad Name'] } }),
    ).toBeNull();
    expect(await send({ message: 'x', requestContext: { connectorsOff: { a: 1 } } })).toMatchObject(
      { status: 400 },
    );
    expect(await send({ message: 'x', requestContext: { noWorkspace: true } })).toMatchObject({
      status: 400,
    });
    expect(
      await check(
        ctx('POST', `${P}/sessions/alice/tool-approval`, {
          toolCallId: 'c',
          approved: true,
          requestContext: { mastra__resourceId: 'bob' },
        }),
      ),
    ).toMatchObject({ status: 400 });
  });

  // Mastra reads a multipart form's fields like a JSON body's, so an unread form would
  // carry a file address or a request-context switch past the checks above.
  it('refuses a form, which Mastra would read and the guard would not', async () => {
    const form = new FormData();
    form.set('message', 'x');
    form.set('requestContext', JSON.stringify({ noWorkspace: true }));
    const raw = new Request(`http://x${P}/sessions/alice/messages`, { method: 'POST', body: form });
    const base = ctx('POST', `${P}/sessions/alice/messages`, {});
    const header = (name: string) =>
      name === 'content-type'
        ? (raw.headers.get('content-type') ?? undefined)
        : base.req.header(name);
    expect(await check({ ...base, req: { ...base.req, raw, header } })).toMatchObject({
      status: 415,
    });
  });

  it('keeps model and mode switches to the allowlists', async () => {
    const post = (sub: string, body: unknown) =>
      check(ctx('POST', `${P}/sessions/alice/${sub}`, body));
    expect(await post('model', { modelId: 'anthropic/claude-haiku-4-5' })).toBeNull();
    expect(await post('model', { modelId: 'openai/o3-pro' })).toMatchObject({ status: 400 });
    expect(await post('mode', { modeId: 'plan' })).toBeNull();
    expect(await post('mode', { modeId: 'build' })).toMatchObject({ status: 400 });
  });
});
