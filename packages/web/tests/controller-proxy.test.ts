import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardController, PROXY_HEADER, upstreamPath } from '@/lib/controller-proxy';
import { configureChatKitProxy } from '@/lib/mastra-proxy';

type Call = { url: string; body: unknown; marked: boolean };
let calls: Call[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        marked: new Headers(init?.headers).has(PROXY_HEADER),
      });
      return Response.json({ ok: true });
    }),
  );
  configureChatKitProxy({ getUserId: () => 'sam', agents: ['assistant'] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  configureChatKitProxy({});
});

const send = (segments: string[], method: string, body?: unknown, query = '') =>
  forwardController(
    new Request(`http://app.test/api/mastra/x${query}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    segments,
  );

describe('the Mastra proxy', () => {
  it("names the signed-in user in a session's path", () => {
    const path = (session: string) =>
      upstreamPath(['agent-controller', 'chat', 'sessions', session, 'threads'], 'sam');
    expect(path('me')).toBe('/api/agent-controller/chat/sessions/sam/threads');
    expect(path('me::work:t1')).toBe(
      '/api/agent-controller/chat/sessions/sam%3A%3Awork%3At1/threads',
    );
    expect(path('bob')).toBeNull();
  });

  it('forwards a listed agent for the signed-in user', async () => {
    await send(['agents', 'assistant', 'send-message'], 'POST', {
      resourceId: 'me',
      threadId: 't1',
      message: 'hi',
    });
    await send(
      ['agents', 'assistant', 'suspended-runs'],
      'GET',
      undefined,
      '?resourceId=me&threadId=t1',
    );
    expect(calls).toEqual([
      {
        url: 'http://localhost:4111/api/agents/assistant/send-message',
        body: { resourceId: 'sam', threadId: 't1', message: 'hi' },
        marked: true,
      },
      {
        url: 'http://localhost:4111/api/agents/assistant/suspended-runs?resourceId=sam&threadId=t1',
        body: undefined,
        marked: true,
      },
    ]);
  });

  it('forwards no agent the host did not list, and nothing else', async () => {
    for (const segments of [
      ['agents', 'chat', 'send-message'],
      ['agents', 'assistant'],
      ['agents'],
      ['tools', 'save_note', 'execute'],
      ['agent-controller', 'other', 'models'],
    ]) {
      expect((await send(segments, 'POST', {})).status, segments.join('/')).toBe(404);
    }
    configureChatKitProxy({});
    expect((await send(['agents', 'assistant', 'send-message'], 'POST', {})).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('keeps an address from walking out of the allowed path', async () => {
    expect((await send(['agent-controller', 'chat', '..', '..', 'tools'], 'POST', {})).status).toBe(
      404,
    );
    // Next decodes `..%2F..%2Ftools` and `%252e%252e` to these.
    for (const segment of ['../../tools', '%2e%2e', '..\\..\\tools']) {
      await send(['agent-controller', 'chat', segment, 'x'], 'POST', {});
      const url = new URL(calls.at(-1)?.url ?? '');
      expect(url.pathname, segment).toMatch(/^\/api\/agent-controller\/chat\/[^/]+\/x$/);
    }
  });
});
