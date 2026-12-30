import { RequestContext } from '@mastra/core/request-context';
import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';
import { TIME_ZONE_KEY } from '../../src/mastra/lib/time-zone';
import { type MessageBody, sendThroughBuiltIn } from '../helpers/built-in-session';

/**
 * The current time reaches the model (lib/turn-context.ts), through the real
 * built-in send-message route on a real AgentController session on AIMock: Mastra's
 * <current-time> signal for the chat agent, today's date as a system message for a
 * subagent, which has no memory.
 *
 * The clock is frozen at 2026-10-16T05:30Z: Thursday 22:30 in Los Angeles, already
 * Friday in UTC. So "When is Friday?" has a different answer in each zone, and the
 * fixtures (fixtures/chat.json) answer from whichever date the model was given.
 */

beforeEach(() => {
  // Only Date: timers stay real, so the stream and AIMock run as usual.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-16T05:30:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Capture every request body sent to the model provider (AIMock's /v1/messages). */
function captureProviderRequests() {
  const sent: string[] = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/v1/messages') && typeof init?.body === 'string') sent.push(init.body);
    return realFetch(input, init);
  });
  return sent;
}

/** One turn through the built-in send-message route; returns the ack and the events. */
const postStream = (resourceId: string, body: MessageBody) => sendThroughBuiltIn(resourceId, body);

/** The chat agent's request (the thread-title call goes to the model too). */
function chatRequestOf(sent: string[]): string {
  return sent.find((body) => body.includes('Never fabricate tool results')) ?? '';
}

describe("today's date (AIMock)", () => {
  it("gives the model the time in UTC and in the user's zone, in a <current-time> signal", async () => {
    const sent = captureProviderRequests();
    const { ack } = await postStream('u-date-la', {
      message: 'When is Friday?',
      requestContext: { timeZone: 'America/Los_Angeles' },
    });

    expect(ack).toEqual({ ok: true });
    const request = JSON.parse(chatRequestOf(sent)) as { system: unknown; messages: unknown };
    const messages = JSON.stringify(request.messages);
    expect(messages).toContain('<current-time>');
    expect(messages).toContain('UTC: Friday, October 16, 2026 at 5 AM UTC');
    expect(messages).toContain('America/Los_Angeles: Thursday, October 15, 2026 at 10 PM PDT');
    // In the conversation, not the system prompt, so the instructions stay the same.
    expect(JSON.stringify(request.system)).not.toContain('UTC: Friday');
  });

  it('resolves "Friday" to the coming Friday in that zone, end to end', async () => {
    const { ack, text } = await postStream('u-date-friday', {
      message: 'When is Friday?',
      requestContext: { timeZone: 'America/Los_Angeles' },
    });

    expect(ack).toEqual({ ok: true });
    expect(text).toContain('Friday is 2026-10-16.');
  });

  // The guard refuses a zone it can't name (controller-guard.test.ts), so the fallback is
  // for a turn that sends none.
  it('falls back to DEFAULT_TIMEZONE (UTC in tests) when the turn names no zone', async () => {
    const sent = captureProviderRequests();
    const { ack, text } = await postStream('u-date-unknown', { message: 'When is Friday?' });

    expect(ack).toEqual({ ok: true });
    expect(chatRequestOf(sent)).toContain('at 5 AM UTC</current-time>');
    expect(text).toContain('Friday is 2026-10-23.');
  });
});

describe("today's date in subagents (AIMock)", () => {
  /** Run one turn on a real session, approving any gate, in Los Angeles time. */
  async function turn(resourceId: string, content: string) {
    const controller = createChatAgentController({
      storage: new InMemoryStore(),
      resourceId,
      browser: null,
    });
    await controller.init();
    const session = await controller.createSession({ resourceId });
    // biome-ignore lint/suspicious/noExplicitAny: AgentControllerEvent union is wide
    const events: any[] = [];
    const unsubscribe = session.subscribe((event) => {
      events.push(event);
      if (event.type === 'tool_approval_required') {
        session.respondToToolApproval({ decision: 'approve', toolCallId: event.toolCallId });
      }
    });
    try {
      await session.thread.create();
      const requestContext = new RequestContext();
      requestContext.set(TIME_ZONE_KEY, 'America/Los_Angeles');
      await session.sendMessage({ content, requestContext });
    } finally {
      unsubscribe();
      await controller.destroy();
    }
    return events;
  }

  const systemsOf = (sent: string[]) =>
    sent.map((body) => {
      const parsed = JSON.parse(body) as { system?: string | { text: string }[] };
      const system =
        typeof parsed.system === 'string'
          ? parsed.system
          : (parsed.system ?? []).map((b) => b.text).join('\n');
      return { body, system };
    });
  const LA_TODAY =
    'Current date and time: Thursday 2026-10-15, between 22:00 and 23:00 (America/Los_Angeles';

  it('a forked subagent run (the chat agent itself) gets the <current-time> signal', async () => {
    const sent = captureProviderRequests();
    const events = await turn('u-date-fork', 'Date test: ask a forked subagent what day it is.');

    expect(JSON.stringify(events)).toContain('The forked subagent answered.');
    // Two requests carry the delegate call: the fork's own (it ends on the cloned call)
    // and the parent's hop after it. Both are the chat agent, and both carry the time.
    const withCall = systemsOf(sent).filter(({ body }) => body.includes('toolu_date_fork'));
    expect(withCall.length).toBeGreaterThanOrEqual(2);
    for (const { body, system } of withCall) {
      expect(system).toContain('Never fabricate tool results');
      expect(body).toContain('America/Los_Angeles: Thursday, October 15, 2026');
    }
  });

  it('a specialist (the writer) gets the date after its own instructions', async () => {
    const sent = captureProviderRequests();
    const events = await turn('u-date-writer', 'Date test: ask the writer what day it is.');

    expect(JSON.stringify(events)).toContain('The writer answered.');
    const writer = systemsOf(sent).find(
      ({ body, system }) =>
        body.includes('Writer date task') && !system.includes('Never fabricate tool results'),
    );
    expect(writer).toBeDefined();
    expect(writer?.system).toContain(LA_TODAY);
    expect(writer?.system.indexOf(LA_TODAY)).toBeGreaterThan(0);
    // The same cache marks as the chat agent (Mastra's AnthropicCacheProcessor).
    expect(writer?.body).toContain('cache_control');
  });
});
