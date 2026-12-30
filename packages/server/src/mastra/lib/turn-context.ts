/**
 * # Turn context: what the agent must know on every turn
 *
 * The model has no clock. Without being told, "Friday", "tomorrow" or "next week" resolve
 * against its training data. This module keeps every agent told the current time, and
 * holds the per-turn context a project adds of its own.
 *
 * - **The chat agent** uses Mastra's `TimeSignalProvider` (`timeSignals`): a
 *   `<current-time>` state signal, read at every model step, persisted in the thread and
 *   appended to (never rewritten), so the conversation prefix stays cacheable. It needs
 *   Memory, which the chat agent has. Its fixed zone is UTC; the user's own zone comes
 *   from their message, where `UserTimeZoneProcessor` stamps it.
 * - **The browser's zone** travels in the turn's request context (`TIME_ZONE_KEY`, put
 *   there by the web client and checked by routes/controller-guard.ts). Without one (a
 *   scheduled run, an old client, an unknown zone) the turn uses `DEFAULT_TIMEZONE`,
 *   then UTC. `UserTimeZoneProcessor` copies it onto the user's message as
 *   `metadata.timeZone`, which the provider reads.
 * - **Subagents** run without Memory, so a state signal can't be tracked there. They get
 *   `todaySection` from `TurnContextProcessor` instead (subagent `inputProcessors`).
 * - **A project's own context** (a business profile, a voice guide) goes in
 *   `turnContextSections`; `TurnContextProcessor` adds it after the instructions on every
 *   step, for the chat agent and every subagent.
 *
 * ## Prompt caching
 *
 * With `PROMPT_CACHE`, `promptCacheProcessors` adds Mastra's `AnthropicCacheProcessor`
 * last: it places Anthropic's `cache_control` marks on the prompt the other processors
 * built (after the system messages, on the conversation tail, around Observational
 * Memory's context), at most four. Other providers are left alone. A cache write costs
 * 1.25x the input price and a read 0.1x, so one read pays for the write.
 */
import type { AgentControllerSubagent } from '@mastra/core/agent-controller';
import type { CoreSystemMessage } from '@mastra/core/llm';
import {
  AnthropicCacheProcessor,
  type ProcessInputArgs,
  type ProcessInputStepArgs,
  type Processor,
} from '@mastra/core/processors';
import type { RequestContext } from '@mastra/core/request-context';
import { TimeSignalProvider } from '@mastra/core/signals';
import { env } from '../../lib/env';
import { isTimeZone, TIME_ZONE_KEY } from './time-zone';

export { isTimeZone, TIME_ZONE_KEY };

/** The zone a turn runs in: the user's, else `DEFAULT_TIMEZONE`, else UTC. */
export function resolveTimeZone(requestContext?: Pick<RequestContext, 'get'>): string {
  const fromUser = requestContext?.get(TIME_ZONE_KEY);
  if (isTimeZone(fromUser)) return fromUser;
  return isTimeZone(env.DEFAULT_TIMEZONE) ? env.DEFAULT_TIMEZONE : 'UTC';
}

/**
 * The chat agent's clock: one `<current-time>` line in UTC plus one in the zone on the
 * user's latest message. Hourly, so a long tool loop adds at most one short update an
 * hour. One instance serves every thread.
 */
export function timeSignals(): TimeSignalProvider {
  return new TimeSignalProvider({
    timeZones: ['UTC'],
    interval: 'hour',
    messageTimeZones: { max: 1 },
  });
}

/** What the chat agent's instructions say about the clock `timeSignals` keeps. */
export const CURRENT_TIME_INSTRUCTIONS = [
  "The latest <current-time> (or <current-time-update>) tells you the date and time. Its UTC line is for reference; when another zone is listed, it is the user's zone, so use it.",
  'Resolve relative dates ("today", "tomorrow", "Friday", "next week") from that date, in that zone. A weekday on its own means its next date. Write dates as YYYY-MM-DD.',
].join('\n');

/** True for a message a person wrote (a user message, or a user signal). */
function isUserMessage(message: ProcessInputArgs['messages'][number]): boolean {
  if (message.role === 'user') return true;
  const signal = (message.content?.metadata as { signal?: { type?: unknown } } | undefined)?.signal;
  return (
    (message.role as string) === 'signal' &&
    (signal?.type === 'user' || signal?.type === 'user-message')
  );
}

/**
 * Puts the turn's zone on the user's newest message as `metadata.timeZone`, where
 * `TimeSignalProvider` reads it (Mastra's built-in message route takes no `attributes`).
 * The edit is in place, so it is saved with the message and later turns see it too.
 * A message that already names a zone keeps it.
 */
export class UserTimeZoneProcessor implements Processor<'user-time-zone'> {
  readonly id = 'user-time-zone' as const;

  processInput({ messages, messageList, requestContext }: ProcessInputArgs) {
    const message = [...messages].reverse().find(isUserMessage);
    if (message) {
      const metadata = (message.content.metadata ?? {}) as Record<string, unknown>;
      if (typeof metadata.timeZone !== 'string' || !metadata.timeZone) {
        message.content.metadata = { ...metadata, timeZone: resolveTimeZone(requestContext) };
      }
    }
    return messageList;
  }
}

/** What a section gets: the turn's request context and the moment the step runs. */
export type TurnContextArgs = { requestContext?: Pick<RequestContext, 'get'>; now: Date };

/** One part of the turn context. Return nothing to leave it out for this turn. */
export type TurnContextSection = (
  args: TurnContextArgs,
) => string | undefined | Promise<string | undefined>;

/** Calendar parts of `date` in `timeZone`. */
function partsIn(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';
  return {
    iso: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: get('weekday'),
    hour: Number(get('hour')),
    offset: get('timeZoneName').replace('GMT', 'UTC') || 'UTC',
  };
}

/**
 * Today's date, weekday and hour in the user's zone, plus the dates of the next seven
 * days by weekday. For agents without Memory (subagents), where `timeSignals` can't run.
 */
export const todaySection: TurnContextSection = ({ requestContext, now }) => {
  const timeZone = resolveTimeZone(requestContext);
  const today = partsIn(now, timeZone);
  // Noon UTC on the zone's calendar date, so adding whole days never crosses a date line.
  const base = Date.parse(`${today.iso}T12:00:00Z`);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(base + (i + 1) * 86_400_000);
    const weekday = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
    return `${weekday} ${d.toISOString().slice(0, 10)}`;
  });
  // The hour, not the minute, so the text changes (and the cache after it) once an hour.
  const hh = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;
  return [
    `Current date and time: ${today.weekday} ${today.iso}, between ${hh(today.hour)} and ${hh(today.hour + 1)} (${timeZone}, ${today.offset}).`,
    `The next seven days: ${week.join(', ')}.`,
    'Resolve relative dates ("today", "tomorrow", "Friday", "next week") from this date, in this time zone. A weekday on its own means its next date in that list. Write dates as YYYY-MM-DD.',
  ].join('\n');
};

/**
 * A project's own per-turn context, in order, for the chat agent and every subagent.
 * Empty by default: append a section here (each returns its text, or nothing to skip a
 * turn). Keep its text byte-for-byte the same until it really changes, so the prompt
 * cache after it holds.
 */
export const turnContextSections: TurnContextSection[] = [];

/** The non-empty texts of these sections, joined, or undefined when there are none. */
export async function joinSections(
  sections: readonly TurnContextSection[],
  args: TurnContextArgs,
): Promise<string | undefined> {
  const texts = await Promise.all(sections.map((section) => section(args)));
  const body = texts.filter((t): t is string => !!t?.trim()).join('\n\n');
  return body || undefined;
}

/**
 * Marks the message this file adds, in its provider options, so a later step can find
 * and replace it. Model providers read only their own key there, so none of them sees it.
 */
const TURN_CONTEXT_KEY = 'turnContext';

function turnContextMessage(content: string): CoreSystemMessage {
  return { role: 'system', content, providerOptions: { [TURN_CONTEXT_KEY]: { added: true } } };
}

function isTurnContext(message: { role: string; providerOptions?: object }): boolean {
  return (
    message.role === 'system' &&
    !!(message.providerOptions as Record<string, unknown> | undefined)?.[TURN_CONTEXT_KEY]
  );
}

/**
 * Adds the turn context after the agent's own system messages, on every model step. A
 * later step is handed the system messages this one returned, so it replaces the turn
 * context the step before it added instead of adding another.
 */
export class TurnContextProcessor implements Processor<'turn-context'> {
  readonly id = 'turn-context' as const;
  private readonly sections: () => readonly TurnContextSection[];
  private readonly now: () => Date;

  constructor({
    sections = () => turnContextSections,
    now = () => new Date(),
  }: {
    /** The sections, read on every step (default: `turnContextSections`). */
    sections?: () => readonly TurnContextSection[];
    now?: () => Date;
  } = {}) {
    this.sections = sections;
    this.now = now;
  }

  async processInputStep({ systemMessages, requestContext }: ProcessInputStepArgs) {
    const own = systemMessages.filter((message) => !isTurnContext(message));
    const content = await joinSections(this.sections(), { requestContext, now: this.now() });
    return { systemMessages: content ? [...own, turnContextMessage(content)] : own };
  }
}

/**
 * Mastra's Anthropic prompt-cache marks, to run LAST among an agent's input processors,
 * or nothing when prompt caching is off. Five-minute marks, as Anthropic's default.
 */
export function promptCacheProcessors(on: boolean = env.PROMPT_CACHE): AnthropicCacheProcessor[] {
  return on ? [new AnthropicCacheProcessor({ ttl: '5m' })] : [];
}

/**
 * A subagent definition with today's date and the project's sections after its own
 * instructions, and the cache marks. Subagents run with a copy of the parent's request
 * context, so they see the user's zone. A forked subagent runs as the chat agent, with
 * its processors, and ignores these.
 */
export function withTurnContext(
  definition: AgentControllerSubagent,
  { promptCache = env.PROMPT_CACHE }: { promptCache?: boolean } = {},
): AgentControllerSubagent {
  return {
    ...definition,
    inputProcessors: [
      ...(definition.inputProcessors ?? []),
      new TurnContextProcessor({ sections: () => [todaySection, ...turnContextSections] }),
      ...promptCacheProcessors(promptCache),
    ],
  };
}
