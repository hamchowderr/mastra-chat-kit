import { groupTitle, START_THREAD_TOOL, workThreadOf } from './work-thread-info';

/**
 * Helpers for the chat-history sidebar thread routes. Mastra message content is
 * heterogeneous (string | { parts } | array), so these normalize it for display.
 */

// biome-ignore lint/suspicious/noExplicitAny: Mastra message content is heterogeneous
export function messageText(m: any): string {
  const content = m?.content;
  if (typeof content === 'string') {
    return content;
  }
  // biome-ignore lint/suspicious/noExplicitAny: part union
  const parts: any[] | undefined = Array.isArray(content?.parts)
    ? content.parts
    : Array.isArray(content)
      ? content
      : undefined;
  if (parts) {
    return parts
      .map((p) => {
        // Assistant text arrives as a text part; the user's own turn (Mastra core
        // ≥1.52 "format 2") arrives as a data-user-message part with the text on
        // data.contents.
        if (p?.type === 'text' && typeof p.text === 'string') return p.text;
        if (p?.type === 'data-user-message' && typeof p?.data?.contents === 'string') {
          return p.data.contents;
        }
        return '';
      })
      .filter(Boolean)
      .join(' ')
      .trim();
  }
  if (typeof content?.text === 'string') {
    return content.text;
  }
  return '';
}

/**
 * Whether a stored message is a work thread's report: a notification signal from the
 * `work-thread` source (lib/work-threads.ts REPORT_SOURCE, named here so this file does
 * not import that one).
 */
// biome-ignore lint/suspicious/noExplicitAny: MastraDBMessage
export function isWorkThreadReport(m: any): boolean {
  const signal = m?.content?.metadata?.signal;
  return (
    m?.role === 'signal' &&
    signal?.type === 'notification' &&
    signal?.attributes?.source === 'work-thread'
  );
}

/**
 * Whether a stored message belongs in the chat the person sees: assistant turns, the
 * person's own turns, and work-thread reports. Mastra stores every other signal in the
 * thread too (role "signal", `metadata.signal.type`): state signals such as Knowledge's
 * held scopes, time signals, system reminders and notifications are context for the
 * model, not chat (`signalToDBMessage` in @mastra/core's signals module).
 */
// biome-ignore lint/suspicious/noExplicitAny: MastraDBMessage
export function isShownMessage(m: any): boolean {
  if (m?.role === 'assistant') return true;
  // Older system reminders were stored as user turns (same test as core's isSystemReminderMessage).
  if (m?.role === 'user') {
    return !m?.content?.metadata?.systemReminder && !messageText(m).startsWith('<system-reminder');
  }
  if (m?.role !== 'signal') return false;
  const type = m?.content?.metadata?.signal?.type;
  return type === 'user' || type === 'user-message' || isWorkThreadReport(m);
}

/** The text of a thread's first turn by the person, for its display title. */
// biome-ignore lint/suspicious/noExplicitAny: MastraDBMessage
export function firstUserText(messages: any[]): string {
  for (const m of messages) {
    if (m?.role === 'assistant' || !isShownMessage(m) || isWorkThreadReport(m)) continue;
    const text = messageText(m);
    if (text) return text;
  }
  return '';
}

/** Thread display title: explicit title → first user message snippet → "New chat". */
// biome-ignore lint/suspicious/noExplicitAny: StorageThreadType
export function threadTitle(thread: any, firstUserMessage?: string): string {
  const title = typeof thread?.title === 'string' ? thread.title.trim() : '';
  if (title) {
    return groupTitle(title, workThreadOf(thread)?.members ?? []);
  }
  const fm = (firstUserMessage ?? '').trim();
  if (fm) {
    return fm.split(/\s+/).slice(0, 8).join(' ');
  }
  return 'New chat';
}

/** `suggest_threads` (work-thread-steering.ts), named here so this file does not import that one. */
const SUGGEST_THREADS = 'suggest_threads';

/** A thread a `start_thread` call made, as a restored message carries it. */
type WorkThreadPart = { type: 'data-work-thread'; data: { threadId: string; title: string } };
/** The threads a `suggest_threads` call offered, as a restored message carries them. */
type SuggestionsPart = {
  type: 'data-thread-suggestions';
  data: { suggestions: Array<{ title: string; why: string }> };
};

/**
 * A UIMessage (AI SDK v7 parts shape) for restoring a thread into the chat UI: its text,
 * plus one `data-work-thread` part per thread a `start_thread` call made in it
 * (lib/work-threads.ts), so a restored main chat still shows the thread it started where
 * it started it, and one `data-thread-suggestions` part per `suggest_threads` card. Other
 * tool calls are not restored.
 */
// biome-ignore lint/suspicious/noExplicitAny: MastraDBMessage
export function toUIMessage(m: any): {
  id: string;
  role: 'user' | 'assistant';
  parts: Array<{ type: 'text'; text: string } | WorkThreadPart | SuggestionsPart>;
} {
  return {
    id: String(m?.id ?? `${m?.threadId ?? 't'}-${m?.createdAt ?? Math.random()}`),
    // A work thread's report is a notification to the chat's agent; it reads as the agent's.
    role: m?.role === 'assistant' || isWorkThreadReport(m) ? 'assistant' : 'user',
    parts: [{ type: 'text', text: messageText(m) }, ...threadParts(m)],
  };
}

/** The threads a message's `start_thread` calls made, and its `suggest_threads` cards. */
function threadParts(
  m: { content?: { parts?: unknown } } | undefined,
): Array<WorkThreadPart | SuggestionsPart> {
  const parts: unknown[] = Array.isArray(m?.content?.parts) ? (m.content.parts as unknown[]) : [];
  return parts.flatMap((p): Array<WorkThreadPart | SuggestionsPart> => {
    const call = (p as { type?: string; toolInvocation?: Record<string, unknown> }).toolInvocation;
    if ((p as { type?: string }).type !== 'tool-invocation' || !call) return [];
    if (call.toolName === SUGGEST_THREADS) {
      // Only a card the tool accepted: a refused or unfinished call offered nothing.
      const offered = (call.result as { suggested?: unknown } | undefined)?.suggested;
      return call.state === 'result' && Array.isArray(offered) ? suggestionsOf(call.args) : [];
    }
    if (call.toolName !== START_THREAD_TOOL) return [];
    const result = call.result as { threadId?: unknown; title?: unknown } | undefined;
    if (typeof result?.threadId !== 'string') return [];
    return [
      {
        type: 'data-work-thread' as const,
        data: {
          threadId: result.threadId,
          title: typeof result.title === 'string' ? result.title : '',
        },
      },
    ];
  });
}

/** A `suggest_threads` call's titles and reasons (the briefs stay in the agent's history). */
function suggestionsOf(args: unknown): SuggestionsPart[] {
  const threads = (args as { threads?: unknown } | undefined)?.threads;
  if (!Array.isArray(threads)) return [];
  const suggestions = threads.flatMap((t) => {
    const { title, why } = (t ?? {}) as { title?: unknown; why?: unknown };
    return typeof title === 'string' && title.trim()
      ? [{ title, why: typeof why === 'string' ? why : '' }]
      : [];
  });
  return suggestions.length > 0
    ? [{ type: 'data-thread-suggestions' as const, data: { suggestions } }]
    : [];
}

/** A short, query-centered excerpt for search results. */
export function searchSnippet(text: string, query: string): string {
  const i = text.toLowerCase().indexOf(query.toLowerCase());
  if (i === -1) {
    return text.slice(0, 100);
  }
  const start = Math.max(0, i - 40);
  const end = Math.min(text.length, i + query.length + 60);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}
