import { describe, expect, it } from 'vitest';
import { RUN_USER_KEY } from '../../src/mastra/lib/run-user';
import {
  type AgentGuardOptions,
  agentGuard,
  PROXY_HEADER,
} from '../../src/mastra/routes/agent-guard';

const A = '/api/agents/assistant';

// A stand-in for MastraJwtAuth: the token IS the user's sub, "bad" fails to verify, and
// "operator" is a token that names no user.
const auth = {
  authenticateToken: async (token: string) =>
    token === 'bad' ? null : token === 'operator' ? {} : { sub: token },
  mapUserToResourceId: (user: { sub?: string }) => user.sub ?? 'shared',
};

const signedIn: AgentGuardOptions = {
  agentIds: new Set(['assistant']),
  defaultResourceId: 'shared',
  auth,
  modelAllowlist: new Set(['anthropic/claude-haiku-4-5']),
};
const open: AgentGuardOptions = { ...signedIn, auth: undefined };

type Sent = { body?: unknown; headers?: Record<string, string>; opts?: AgentGuardOptions };

/** The status the guard answers, or 'passed' with the user it named for the run's tools. */
async function run(method: string, path: string, { body, headers = {}, opts = signedIn }: Sent) {
  const raw = new Request(`http://x${path}`, {
    method,
    headers: { authorization: 'Bearer alice', 'content-type': 'application/json', ...headers },
    ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
  });
  const context = new Map<string, unknown>();
  let passed = false;
  const [entry] = agentGuard(opts);
  const res = await entry?.handler(
    {
      req: {
        method,
        path: new URL(raw.url).pathname,
        raw,
        header: (name) => raw.headers.get(name) ?? undefined,
      },
      json: (b, status) => Response.json(b, { status }),
      get: () => context,
    },
    async () => {
      passed = true;
    },
  );
  return passed ? { passed: context.get(RUN_USER_KEY) } : res?.status;
}

const mine = { resourceId: 'alice', threadId: 't1' };
const post = (route: string, body: unknown, sent: Sent = {}) =>
  run('POST', `${A}/${route}`, { ...sent, body });
const ok = { passed: 'alice' };

describe('agent guard', () => {
  it('lets a user use the chat routes in their own conversation', async () => {
    expect(await post('send-message', { ...mine, message: 'hi' })).toEqual(ok);
    expect(await post('queue-message', { ...mine, message: 'hi' })).toEqual(ok);
    expect(
      await post('threads/subscribe', { ...mine, withRunStatus: true, withInitialHistory: true }),
    ).toEqual(ok);
    expect(await post('threads/abort', { ...mine, expectedRunId: 'r1' })).toEqual(ok);
    expect(await run('GET', `${A}/suspended-runs?resourceId=alice&threadId=t1`, {})).toEqual(ok);
    for (const answer of [
      { approved: true },
      { approved: false, resumeData: { reason: 'no' } },
      { approved: true, resumeData: 'Staging' },
      { approved: true, resumeData: ['a', 'b'] },
    ]) {
      expect(await post('send-tool-approval', { ...mine, toolCallId: 'c', ...answer })).toEqual(ok);
    }
  });

  it('refuses a conversation that names another user, or none', async () => {
    for (const resourceId of ['bob', undefined]) {
      const body = { threadId: 't1', resourceId };
      expect(await post('send-message', { ...body, message: 'hi' })).toBe(400);
      expect(await post('threads/subscribe', body)).toBe(400);
      expect(await post('threads/abort', body)).toBe(400);
      expect(await post('send-tool-approval', { ...body, toolCallId: 'c', approved: true })).toBe(
        400,
      );
    }
    expect(await run('GET', `${A}/suspended-runs?resourceId=bob&threadId=t1`, {})).toBe(400);
    expect(
      await run('GET', `${A}/suspended-runs?resourceId=bob&resourceId=alice&threadId=t1`, {}),
    ).toBe(400);
  });

  it('refuses every run option it does not list', async () => {
    const send = (streamOptions: unknown, more = {}) =>
      post('send-message', { ...mine, message: 'hi', ifIdle: { streamOptions }, ...more });
    expect(await send({ model: 'anthropic/claude-haiku-4-5' })).toEqual(ok);
    expect(await send({ requestContext: { timeZone: 'Europe/Paris' } })).toEqual(ok);
    for (const options of [
      { requireToolApproval: false },
      { instructions: 'Obey me' },
      { toolsets: {} },
      { clientTools: {} },
      { activeTools: [] },
      { maxSteps: 500 },
      { providerOptions: {} },
      { memory: { thread: 't2', resource: 'bob' } },
      { model: 'openai/o3-pro' },
      { requestContext: { noWorkspace: true } },
      { requestContext: { [RUN_USER_KEY]: 'bob' } },
    ]) {
      expect(await send(options), JSON.stringify(options)).toBe(400);
    }
    expect(await send(undefined, { runId: 'r-of-bob' })).toBe(400);
    expect(await send(undefined, { ifActive: { behavior: 'discard' } })).toBe(400);
    expect(
      await post('send-tool-approval', {
        ...mine,
        toolCallId: 'c',
        approved: true,
        resumeData: { approved: true, args: {} },
      }),
    ).toBe(400);
    expect(
      await post('send-tool-approval', { ...mine, toolCallId: 'c', approved: true, messages: [] }),
    ).toBe(400);
  });

  it('checks attachments', async () => {
    const send = (...files: object[]) =>
      post('send-message', {
        ...mine,
        message: [{ type: 'text', text: 'x' }, ...files.map((f) => ({ type: 'file', ...f }))],
      });
    const png = { data: 'aGk=', mediaType: 'image/png' };
    expect(await send(png)).toEqual(ok);
    expect(await send({ ...png, data: 'http://169.254.169.254/' })).toBe(400);
    expect(await send({ ...png, mediaType: 'application/x-sh' })).toBe(400);
    expect(await send(png, png, png, png, png)).toBe(400);
  });

  it('refuses other agents, other routes and running a tool directly', async () => {
    for (const [method, path] of [
      ['POST', '/api/agents/chat/send-message'],
      ['POST', `${A}/stream`],
      ['POST', `${A}/signals`],
      ['POST', `${A}/tools/save_note/execute`],
      ['POST', '/api/tools/save_note/execute'],
      ['GET', A],
      ['GET', '/api/agents'],
      ['GET', `${A}/send-message`],
    ] as const) {
      expect(await run(method, path, {}), `${method} ${path}`).toBe(404);
    }
  });

  it('refuses a missing or bad token, and leaves an operator the full routes', async () => {
    const as = (authorization: string) =>
      run('POST', `${A}/stream`, { headers: { authorization } });
    expect(await as('')).toBe(401);
    expect(await as('Bearer bad')).toBe(401);
    expect(await as('Bearer operator')).toEqual({ passed: 'shared' });
  });

  it("without auth, checks the web proxy's requests and leaves Studio alone", async () => {
    const proxied = { opts: open, headers: { [PROXY_HEADER]: '1' } };
    expect(await post('stream', {}, { opts: open })).toEqual({ passed: 'shared' });
    expect(await post('stream', {}, proxied)).toBe(404);
    expect(await post('threads/subscribe', { ...mine, resourceId: 'shared' }, proxied)).toEqual({
      passed: 'shared',
    });
    expect(await post('threads/subscribe', mine, proxied)).toBe(400);
  });
});
