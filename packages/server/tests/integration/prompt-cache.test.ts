import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatAgent } from '../../src/mastra/agents/chat';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { features } from '../../src/mastra/lib/features';
import { turnContextSections } from '../../src/mastra/lib/turn-context';
import { createControllerRoutes } from '../../src/mastra/routes/controller';
import type { ChatServerDeps } from '../../src/mastra/routes/types';
import { ctx, deps, find } from '../helpers/route-harness';

/**
 * Prompt caching and the clock (lib/turn-context.ts) on the wire: the Anthropic request
 * the model provider receives (AIMock's /v1/messages) carries Mastra's cache marks and
 * the <current-time> signal in the user's zone.
 */

afterEach(() => vi.restoreAllMocks());

type Block = { text: string; cache_control?: unknown };
type Request = {
  system?: Block[];
  tools?: { name: string; cache_control?: unknown }[];
  messages?: { content: unknown }[];
  cache_control?: unknown;
};

/** Every Anthropic request body sent to AIMock, parsed. */
function captureProviderRequests() {
  const sent: Request[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/v1/messages') && typeof init?.body === 'string') {
      sent.push(JSON.parse(init.body) as Request);
    }
    return realFetch(input, init);
  });
  return sent;
}

/** The chat agent's request (the thread-title call goes to the model too). */
const chatRequest = (sent: Request[]) =>
  sent.find((r) => r.system?.some((b) => b.text.includes('Never fabricate tool results')));

/** How many cache breakpoints a request carries; Anthropic refuses more than four. */
const breakpoints = (r: Request) => JSON.stringify(r).split('"cache_control"').length - 1;

async function postStream(resourceId: string, text: string) {
  const controller = createChatAgentController({
    storage: new InMemoryStore(),
    resourceId,
    browser: null,
  });
  await controller.init();
  const session = await controller.createSession({ resourceId });
  try {
    const route = find(
      createControllerRoutes(
        deps({
          getSession: () => Promise.resolve(session),
          getAgentController: () =>
            Promise.resolve(
              controller as unknown as Awaited<ReturnType<ChatServerDeps['getAgentController']>>,
            ),
        }),
      ),
      '/agent-controller/stream',
      'POST',
    );
    const { c } = ctx({ body: { text, timeZone: 'Asia/Tokyo' } });
    const res = await route.handler(c);
    if (res instanceof Response) await res.text();
  } finally {
    await controller.destroy();
  }
}

describe('prompt caching on (AIMock)', () => {
  it('marks the end of the system prompt and the conversation tail, at most four', async () => {
    const sent = captureProviderRequests();
    await postStream('u-cache-on', 'When is Friday?');

    const request = chatRequest(sent);
    expect(request).toBeDefined();
    const system = request?.system ?? [];
    // The last system block closes the cached prefix: the tool schemas (sent first) and
    // every system block up to it.
    expect(system.at(-1)?.cache_control).toBeDefined();
    expect(JSON.stringify(request?.messages?.at(-1))).toContain('cache_control');
    expect(request?.tools?.every((t) => !t.cache_control)).toBe(true);
    expect(breakpoints(request as Request)).toBeLessThanOrEqual(4);
  });

  it("tells the model the time in UTC and in the user's zone", async () => {
    const sent = captureProviderRequests();
    await postStream('u-clock', 'When is Friday?');

    const wire = JSON.stringify(chatRequest(sent));
    expect(wire).toContain('<current-time>');
    expect(wire).toMatch(/UTC: \w+day, /);
    expect(wire).toMatch(/Asia\/Tokyo: \w+day, /);
  });

  it("puts a project's section after the instructions, with the system prompt cached", async () => {
    const profile = () => 'About the business: Example Studio, a test bakery.';
    turnContextSections.push(profile);
    try {
      const sent = captureProviderRequests();
      await postStream('u-cache-section', 'When is Friday?');

      const system = chatRequest(sent)?.system ?? [];
      const at = system.findIndex((b) => b.text.startsWith('About the business'));
      expect(at).toBeGreaterThan(0);
      expect(system[0]?.text).toContain('You are a helpful, concise assistant.');
      expect(system.at(-1)?.cache_control).toBeDefined();
    } finally {
      turnContextSections.splice(turnContextSections.indexOf(profile), 1);
    }
  });
});

describe('prompt caching off (AIMock)', () => {
  it('sends no cache_control at all', async () => {
    const agent = createChatAgent({ ...features, promptCache: false });
    new Mastra({ agents: { chat: agent }, storage: new InMemoryStore() });
    const sent = captureProviderRequests();
    await agent.generate('When is Friday?', {
      memory: { thread: 'cache-off', resource: 'u-cache-off' },
    });

    const request = chatRequest(sent);
    expect(request).toBeDefined();
    expect(JSON.stringify(request)).not.toContain('cache_control');
  });
});
