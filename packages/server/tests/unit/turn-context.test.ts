import type { AgentControllerSubagent } from '@mastra/core/agent-controller';
import { AnthropicCacheProcessor } from '@mastra/core/processors';
import { RequestContext } from '@mastra/core/request-context';
import { TimeSignalProvider } from '@mastra/core/signals';
import { describe, expect, it } from 'vitest';
import {
  isTimeZone,
  promptCacheProcessors,
  resolveTimeZone,
  TIME_ZONE_KEY,
  TurnContextProcessor,
  timeSignals,
  todaySection,
  UserTimeZoneProcessor,
  withTurnContext,
} from '../../src/mastra/lib/turn-context';
import { streamBodySchema } from '../../src/mastra/routes/stream-body';

/**
 * Today's date for the agent (lib/turn-context.ts). The clock is fixed at
 * 2026-10-16T05:30Z: Thursday 22:30 in Los Angeles, already Friday 05:30 in UTC.
 */
const NOW = new Date('2026-10-16T05:30:00Z');
const inZone = (timeZone?: string) => {
  const rc = new RequestContext();
  if (timeZone !== undefined) rc.set(TIME_ZONE_KEY, timeZone);
  return rc;
};

describe('time zones', () => {
  it('accepts IANA zones and UTC, refuses anything else', () => {
    expect(isTimeZone('America/Los_Angeles')).toBe(true);
    expect(isTimeZone('Europe/London')).toBe(true);
    expect(isTimeZone('UTC')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isTimeZone('')).toBe(false);
    expect(isTimeZone(42)).toBe(false);
  });

  it("uses the user's zone, and falls back to DEFAULT_TIMEZONE (UTC here) without one", () => {
    expect(resolveTimeZone(inZone('Asia/Tokyo'))).toBe('Asia/Tokyo');
    expect(resolveTimeZone(inZone())).toBe('UTC');
    expect(resolveTimeZone(inZone('Mars/Olympus_Mons'))).toBe('UTC');
    expect(resolveTimeZone(undefined)).toBe('UTC');
  });

  it('the stream body keeps a known zone and drops an unknown one, never refusing the turn', () => {
    const ok = streamBodySchema.parse({ text: 'hi', timeZone: 'America/New_York' });
    expect(ok.timeZone).toBe('America/New_York');
    const unknown = streamBodySchema.safeParse({ text: 'hi', timeZone: 'Mars/Olympus_Mons' });
    expect(unknown.success).toBe(true);
    expect(unknown.data?.timeZone).toBeUndefined();
    expect(streamBodySchema.parse({ text: 'hi' }).timeZone).toBeUndefined();
  });
});

describe("today's date", () => {
  it("states the date, weekday and time in the user's zone, and the next seven days", async () => {
    const text = await todaySection({ requestContext: inZone('America/Los_Angeles'), now: NOW });
    expect(text).toContain(
      'Current date and time: Thursday 2026-10-15, between 22:00 and 23:00 (America/Los_Angeles, UTC-07:00).',
    );
    expect(text).toContain(
      'The next seven days: Friday 2026-10-16, Saturday 2026-10-17, Sunday 2026-10-18, Monday 2026-10-19, Tuesday 2026-10-20, Wednesday 2026-10-21, Thursday 2026-10-22.',
    );
  });

  it('is a different day in another zone', async () => {
    const text = await todaySection({ requestContext: inZone('UTC'), now: NOW });
    expect(text).toContain(
      'Current date and time: Friday 2026-10-16, between 05:00 and 06:00 (UTC, UTC+00:00).',
    );
    expect(text).toContain('The next seven days: Saturday 2026-10-17,');
    expect(text).toContain('Friday 2026-10-23.');
  });
});

type SystemMessage = { role: 'system'; content: string; providerOptions?: unknown };

/** One processInputStep on these system messages. */
const step = (
  processor: TurnContextProcessor,
  systemMessages: SystemMessage[],
  requestContext?: RequestContext,
) =>
  processor.processInputStep({
    systemMessages,
    requestContext,
  } as unknown as Parameters<TurnContextProcessor['processInputStep']>[0]) as Promise<{
    systemMessages: SystemMessage[];
  }>;

describe('TurnContextProcessor', () => {
  const withDate = new TurnContextProcessor({ now: () => NOW, sections: () => [todaySection] });

  it('adds its sections AFTER the existing system messages, leaving them untouched', async () => {
    const instructions = { role: 'system' as const, content: 'You are a helpful assistant.' };
    const result = await step(withDate, [instructions], inZone('America/Los_Angeles'));
    expect(result.systemMessages[0]).toBe(instructions);
    expect(result.systemMessages).toHaveLength(2);
    expect(String(result.systemMessages[1]?.content)).toContain('Thursday 2026-10-15');
  });

  it('takes extra sections, in order, for a project to extend', async () => {
    const processor = new TurnContextProcessor({
      now: () => NOW,
      sections: () => [todaySection, () => 'Business: Example Studio.', () => undefined],
    });
    const result = await step(processor, [], inZone('UTC'));
    const content = String(result.systemMessages[0]?.content);
    expect(content.indexOf('Current date and time')).toBeLessThan(content.indexOf('Business:'));
    expect(content.endsWith('Business: Example Studio.')).toBe(true);
  });

  it('adds nothing when no section has text (the chat agent by default)', async () => {
    const result = await step(new TurnContextProcessor(), [{ role: 'system', content: 'I.' }]);
    expect(result.systemMessages).toEqual([{ role: 'system', content: 'I.' }]);
  });

  // A real run hands each step the system messages the step before returned.
  it("replaces, not repeats, its message when a step gets the last step's output", async () => {
    let messages: SystemMessage[] = [{ role: 'system', content: 'Instructions.' }];
    for (let i = 0; i < 4; i++) messages = (await step(withDate, messages)).systemMessages;
    expect(messages).toHaveLength(2);
    expect(JSON.stringify(messages)).not.toContain('cacheControl');
  });
});

describe("the chat agent's clock", () => {
  it("is Mastra's TimeSignalProvider", () => {
    expect(timeSignals()).toBeInstanceOf(TimeSignalProvider);
  });

  type Msg = { role: string; content: { format: 2; parts: never[]; metadata?: object } };
  const run = (messages: Msg[], requestContext: RequestContext) =>
    new UserTimeZoneProcessor().processInput({
      messages,
      messageList: 'list',
      requestContext,
    } as unknown as Parameters<UserTimeZoneProcessor['processInput']>[0]);
  const msg = (role: string, metadata?: object): Msg => ({
    role,
    content: { format: 2, parts: [], ...(metadata ? { metadata } : {}) },
  });

  it("stamps the turn's zone on the newest user message only", () => {
    const old = msg('user');
    const reply = msg('assistant');
    const latest = msg('user', { keep: 1 });
    expect(run([old, reply, latest], inZone('Asia/Tokyo'))).toBe('list');
    expect(latest.content.metadata).toEqual({ keep: 1, timeZone: 'Asia/Tokyo' });
    expect(old.content.metadata).toBeUndefined();
    expect(reply.content.metadata).toBeUndefined();
  });

  it('counts a user signal as a user message, and falls back to DEFAULT_TIMEZONE', () => {
    const signal = msg('signal', { signal: { type: 'user-message' } });
    run([signal], inZone());
    expect(signal.content.metadata).toMatchObject({ timeZone: 'UTC' });
  });

  it('keeps a zone the message already carries', () => {
    const latest = msg('user', { timeZone: 'Europe/Paris' });
    run([latest], inZone('Asia/Tokyo'));
    expect(latest.content.metadata).toEqual({ timeZone: 'Europe/Paris' });
  });
});

describe('prompt caching', () => {
  it("is Mastra's AnthropicCacheProcessor when on, nothing when off", () => {
    const on = promptCacheProcessors(true);
    expect(on).toHaveLength(1);
    expect(on[0]).toBeInstanceOf(AnthropicCacheProcessor);
    expect(promptCacheProcessors(false)).toEqual([]);
  });
});

describe('subagents', () => {
  const definition: AgentControllerSubagent = {
    id: 'writer',
    name: 'Writer',
    description: 'Writes.',
    instructions: 'You write things.',
  };

  it('keep their instructions, and get the date and the cache marks as processors', async () => {
    const wrapped = withTurnContext(definition, { promptCache: true });
    expect(wrapped.instructions).toBe('You write things.');
    const [context, cache] = wrapped.inputProcessors ?? [];
    expect(context).toBeInstanceOf(TurnContextProcessor);
    expect(cache).toBeInstanceOf(AnthropicCacheProcessor);
    const result = await step(context as TurnContextProcessor, [], inZone('Asia/Tokyo'));
    expect(result.systemMessages[0]?.content).toContain('(Asia/Tokyo, UTC+09:00)');
  });

  it('without promptCache, get only the date', () => {
    const wrapped = withTurnContext(definition, { promptCache: false });
    expect(wrapped.inputProcessors).toHaveLength(1);
  });
});
