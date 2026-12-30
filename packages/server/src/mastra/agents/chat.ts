import { randomUUID } from 'node:crypto';
import { Agent } from '@mastra/core/agent';
import { TaskSignalProvider } from '@mastra/core/signals';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { env } from '../../lib/env';
import { chatKnowledge, KNOWLEDGE_SCOPE } from '../lib/chat-knowledge';
import { type ChatFeatures, features as defaultFeatures } from '../lib/features';
import { putImage } from '../lib/image-store';
import { liveScorers } from '../lib/live-scorers';
import { createDefaultMemory } from '../lib/memory';
import { defaultInputProcessors, defaultOutputProcessors } from '../lib/processors';
import { toolScopeProcessor } from '../lib/tool-scope';
import {
  CURRENT_TIME_INSTRUCTIONS,
  promptCacheProcessors,
  TurnContextProcessor,
  timeSignals,
  UserTimeZoneProcessor,
} from '../lib/turn-context';
import { getChatWorkspace } from '../lib/workspace';
import { listSchedules, startSchedule, stopSchedule } from '../tools/schedule';

/**
 * # Chat Assistant (mastra-chat-kit reference agent)
 *
 * A general conversational agent whose only job is to exercise the full chat UI
 * surface: streamed text, reasoning, tool input/output rendering, and sources.
 * The AgentController drives THIS agent — it is the one engine this kit ships.
 *
 * Endpoint: Mastra's built-in session routes (/api/agent-controller/chat/sessions/...). Mastra
 * Studio also drives it directly at /api/agents/chat.
 *
 * The demo tool (getWeather) is deterministic so AIMock fixtures can drive it with zero
 * spend. Knowledge (lib/chat-knowledge.ts) is real: its knowledge_* tools search and
 * read the pages synced from KNOWLEDGE_DIR, and the UI renders their results as sources.
 */

/** Instant tool → exercises <Tool>/<ToolInput>/<ToolOutput> rendering. */
export const getWeather = createTool({
  id: 'getWeather',
  description:
    'Get the current weather for a location. Call this whenever the user asks about weather.',
  inputSchema: z.object({
    location: z.string().describe('City name, e.g. "Los Angeles"'),
  }),
  outputSchema: z.object({
    location: z.string(),
    temperatureC: z.number(),
    condition: z.string(),
  }),
  execute: async ({ location }) => {
    // Deterministic pseudo-weather derived from the location string so the same
    // input always yields the same output (AIMock-friendly).
    const seed = [...location].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    const conditions = ['Sunny', 'Cloudy', 'Rainy', 'Windy', 'Clear'];
    return {
      location,
      temperatureC: 10 + (seed % 20),
      condition: conditions[seed % conditions.length],
    };
  },
});

/**
 * The media type of base64 image bytes, read from their magic number. We ask
 * OpenAI for WebP, but a provider (or an AIMock fixture) can hand back another
 * format, and a wrong label breaks the rendered <Image>. Defaults to WebP.
 */
export function sniffImageType(base64: string): string {
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  return 'image/webp';
}

/**
 * Generates a real image via OpenAI's image API → exercises the <Image> element
 * with model-produced output. Cross-provider on purpose: the chat model (e.g.
 * Claude) decides to call this; the tool itself hits OpenAI's image endpoint.
 */
export const generateImage = createTool({
  id: 'generateImage',
  description:
    'Generate an image from a text prompt. Call this whenever the user asks for an image, picture, drawing, or illustration.',
  inputSchema: z.object({
    prompt: z.string().describe('A vivid description of the image to generate'),
  }),
  outputSchema: z.object({
    imageId: z.string(),
    mediaType: z.string(),
    prompt: z.string(),
  }),
  execute: async ({ prompt }) => {
    const base = process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1';
    // Keep the output SMALL: a 1024x1024 PNG base64 (~2MB) would overflow the
    // model's context on the continuation step. WebP + low quality + compression
    // yields ~30-60KB, which flows through the agent + memory cleanly.
    const res = await fetch(`${base}/images/generations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-image-1-mini',
        prompt,
        size: '1024x1024',
        quality: 'low',
        output_format: 'webp',
        output_compression: 40,
        n: 1,
      }),
    });
    if (!res.ok) {
      throw new Error(`image generation failed: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as { data?: Array<{ b64_json?: string }> };
    const base64 = json.data?.[0]?.b64_json ?? '';
    const mediaType = sniffImageType(base64);
    // Stash the bytes server-side; hand the model only a tiny id (served via
    // GET /images/:id), so the image never enters the model context.
    const imageId = randomUUID();
    putImage(base64, mediaType, imageId);
    return { imageId, mediaType, prompt };
  },
});

/**
 * Lets the agent set its OWN objective when it recognizes the user wants a standing
 * goal to work toward over several turns — the agentic-native way to start a goal-
 * driven run (no UI button). Writes the objective to the current thread's durable
 * state via `setObjective`; the agent's `goal` config then judges each turn and loops
 * until it passes or the run budget is hit (emitting `goal_evaluation` → the GoalCard).
 * Resolves the runtime agent (with the controller storage propagated) from the tool
 * context, falling back to the module singleton.
 */
export const setGoal = createTool({
  id: 'setGoal',
  description:
    'Set a persistent objective to work toward over multiple turns. Call this when the user asks you to keep working until something is achieved, gives you a standing goal, or wants iterative refinement ("keep going until…", "your goal is…", "don\'t stop until…", "iterate until it\'s good"). Do NOT call it for one-shot requests. After calling it, start working — a judge scores each turn and you keep going until the goal is met.',
  inputSchema: z.object({
    objective: z.string().describe('A crisp, verifiable restatement of the goal to work toward.'),
    maxRuns: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Optional cap on judged iterations before the goal stops (defaults to the agent config).',
      ),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    objective: z.string(),
    status: z.string(),
    maxRuns: z.number().optional(),
  }),
  execute: async ({ objective, maxRuns }, ctx) => {
    const threadId = ctx?.agent?.threadId;
    const resourceId = ctx?.agent?.resourceId;
    // Resolve the RUNNING agent by id from the tool context's Mastra — its storage is the
    // controller store the in-loop goal step reads back. Resolving by id (not by importing
    // `chatAgent`) also avoids a tool⇄agent circular reference. `setObjective` no-ops
    // without a memory-backed thread, so guard on threadId + a resolved agent.
    const agent = ctx?.mastra?.getAgent(ctx?.agent?.agentId ?? 'chat');
    if (!threadId || !agent) {
      return { ok: false, objective, status: 'unavailable' };
    }
    const record = await agent.setObjective(objective, {
      threadId,
      ...(resourceId ? { resourceId } : {}),
      ...(typeof maxRuns === 'number' && maxRuns > 0 ? { maxRuns } : {}),
    });
    return {
      ok: true,
      objective: record?.objective ?? objective,
      status: record?.status ?? 'active',
      ...(record?.maxRuns ? { maxRuns: record.maxRuns } : {}),
    };
  },
});

const SUBAGENT_GUIDE: Record<keyof ChatFeatures['subagents'], string> = {
  code: '"code" for building/editing/running code and tests in the sandbox',
  research: `"research" for open-ended "find out / look up / compare / what's the latest" questions that need the live web + sources`,
  writer: '"writer" for drafting long-form content (docs, summaries, posts, explanations)',
  review:
    '"review" to audit existing code or a draft and report findings — it is read-only, so send it work that already exists and act on its findings yourself',
  data: '"data" for SQL against the versioned Dolt database',
};

/**
 * The chat agent's instructions for a set of RESOLVED features: a line per tool, and
 * a guide entry per specialist actually offered (resolveFeatures already dropped code
 * without a sandbox, research without Firecrawl or a browser, data without Dolt), so the agent is
 * never told about something it can't call.
 */
export function chatInstructions(f: ChatFeatures): string {
  const enabled = (Object.keys(SUBAGENT_GUIDE) as (keyof ChatFeatures['subagents'])[]).filter(
    (k) => f.subagents[k],
  );
  const lines = [
    ...(f.demoTools ? ['- When the user asks about weather, call getWeather.'] : []),
    ...(f.knowledge
      ? [
          '- When the user asks a factual or how-to question, search Knowledge with knowledge_search first and ground your answer in the pages you found, citing their names. When Knowledge has nothing on it, say so.',
        ]
      : []),
    ...(f.generateImage
      ? [
          '- When the user asks for an image, picture, drawing, or illustration, call generateImage with a vivid prompt.',
        ]
      : []),
    ...(f.browser === 'firecrawl' ? [FIRECRAWL_BROWSER_INSTRUCTIONS] : []),
    ...(enabled.length
      ? [
          `- For substantial, self-contained work, delegate to a specialist subagent via the subagent tool rather than doing it inline. Pick the agentType by the task: ${enabled.map((k) => SUBAGENT_GUIDE[k]).join('; ')}. A subagent can't see this conversation, so put ALL the context it needs in the task. Handle small, quick things yourself.`,
        ]
      : []),
    '- When the user gives you a STANDING objective to work toward over multiple turns — "keep going until…", "your goal is…", "don\'t stop until…", "iterate until it\'s good" — call setGoal with a crisp, verifiable restatement, then start working. A judge scores each turn and you keep iterating until it\'s met. Do NOT call setGoal for ordinary one-shot requests; just answer those.',
    "- For a task that is complex, multi-step, ambiguous, or risky (touches many files, changes or deletes things, or where getting the approach wrong is costly), PLAN FIRST: briefly research if needed, write a short, ordered plan to a Markdown file under plans/ with mastra_workspace_write_file, then call submit_plan with that file's path and wait for approval before doing the work. Don't plan for simple, one-shot, or read-only requests — just do those directly.",
    "- When you need something from the user that you don't have and can't sensibly assume — a genuinely ambiguous request (which of several things they mean) OR a required detail that's missing (a name, value, or choice you can't default) — ALWAYS ask through the ask_user tool, NEVER in plain prose. (A plain-text question just stalls the turn; ask_user gives the user a real prompt that resumes the run with their answer.) Call ask_user with ONE clear, specific question, and pass `options` (2–4 concise labels) when the likely answers are known so the user can pick instead of typing. Ask once, then continue with the answer. Don't use it for things you can reasonably infer or default — for trivial gaps, act on a sensible assumption and say what you assumed.",
    "- For a task with several distinct steps, track it with the task tools: call task_write once to lay out the steps up front, then task_update / task_complete as you finish each one, so the user can watch progress. Skip this for single-step or trivial requests — don't narrate a one-liner as a task list.",
    `- When the user wants something to happen later on a timer, call start_schedule with the prompt to run; it returns a schedule id and fires into this conversation. Repeating ("every morning…", "remind me every hour…", "run X daily…"): give a cron expression in the user's time zone, plus endAt when it should stop on a date ("every day until Friday"). Once at a set time ("remind me at 3pm", "tomorrow at 9, check…"): give runAt, an ISO time with the user's offset. To stop or cancel one, call stop_schedule with its id (use list_schedules first if you don't have it). Don't schedule a "do this now" task: just do it.`,
    '- Keep responses tight and skimmable. Use markdown (lists, code blocks) where it helps.',
    '- Never fabricate tool results; only state what the tools return.',
  ];
  return `You are a helpful, concise assistant.\n\n${lines.join('\n')}\n\n${CURRENT_TIME_INSTRUCTIONS}`;
}

/**
 * How to use the Firecrawl browser (lib/firecrawl-browser.ts), only when it is the browser.
 * Its tools come from the provider (FirecrawlBrowser.getTools()), so the names here are
 * @mastra/agent-browser's.
 */
const FIRECRAWL_BROWSER_INSTRUCTIONS =
  '- When a page needs a real browser — clicking through, filling in a form, content that only appears after interaction — use the browser tools: browser_goto to open the page, browser_snapshot to read it and get element refs (@e1, @e2, …), then act with those refs (browser_click, browser_type, …) and snapshot again to check the result. Opening a site and every action on a page ask the user first, so to just read a page prefer firecrawl_scrape. The browser closes when your turn ends.';

/** The chat agent's own tools for a set of features (the workspace adds its own). */
export function chatTools(f: ChatFeatures) {
  return {
    ...(f.demoTools ? { getWeather } : {}),
    ...(f.generateImage ? { generateImage } : {}),
    setGoal,
    // Keyed by their ids: the key is the name the model is offered and that approvals,
    // categories and the instructions use, so it must match `start_schedule` etc.
    start_schedule: startSchedule,
    stop_schedule: stopSchedule,
    list_schedules: listSchedules,
  };
}

// Appended when the composer's "Search" toggle is on. The controller passes
// `webSearch: true` on the request context (the composer's Search toggle, sent in the message's requestContext). No
// provider-executed web_search tool is involved (@mastra/core's loop can't forward those
// results); the agent searches with its own tools, so the text names the path it has:
// - Firecrawl (FIRECRAWL_API_KEY): firecrawl_search + firecrawl_scrape, from the
//   controller's tools (lib/firecrawl.ts). Needs no sandbox or browser.
//   With the Firecrawl browser (BROWSER_PROVIDER=firecrawl) it also hears about the
//   browser_* tools, for pages that need interaction.
// - otherwise the workspace browser (the SAME Chrome the Browser panel screencasts),
//   which it drives through the sandbox, so resolveFeatures only leaves it on with one.
// With neither, the toggle adds nothing: the agent has no way to reach the web.
const FIRECRAWL_SEARCH_INSTRUCTIONS = `

The user has enabled web search for this turn. Look things up on the live web with your Firecrawl tools:
- Call firecrawl_search to find current sources before answering anything time-sensitive, factual, or about current events.
- When a result's excerpt is not enough, read that page with firecrawl_scrape.
- Prefer what you found over your training data, and cite the URLs you actually used.`;

const FIRECRAWL_BROWSER_SEARCH_INSTRUCTIONS = `
- If what you need only shows after clicking through or filling something in, open the page with the browser tools (browser_goto, then browser_snapshot). The user can watch in the Browser panel.`;

const BROWSER_SEARCH_INSTRUCTIONS = `

The user has enabled web search for this turn. Use your browser tools to look things up on the live web:
- Navigate to relevant pages and read them before answering anything time-sensitive, factual, or about current events.
- Prefer real browsing over your training data, and cite the URLs you actually visited.
- The user can watch you browse in the Browser panel, so keep your navigation purposeful.`;

/** What the "Search" toggle adds for a set of RESOLVED features, or '' when it can't search. */
export function webSearchInstructions(f: ChatFeatures): string {
  if (f.firecrawl) {
    return (
      FIRECRAWL_SEARCH_INSTRUCTIONS +
      (f.browser === 'firecrawl' ? FIRECRAWL_BROWSER_SEARCH_INSTRUCTIONS : '')
    );
  }
  if (f.browser) return BROWSER_SEARCH_INSTRUCTIONS;
  return '';
}

/**
 * Build the chat agent for a set of features. The server runs ONE (`chatAgent`, from
 * the env switches); tests build others to exercise a given combination.
 */
export function createChatAgent(f: ChatFeatures = defaultFeatures): Agent {
  const baseInstructions = chatInstructions(f);
  const searchInstructions = webSearchInstructions(f);
  return new Agent({
    id: 'chat',
    name: 'Chat Assistant',
    description:
      'General conversational assistant that exercises the full chat UI: streamed text, reasoning, tool input/output, sources, and images. The reference agent for mastra-chat-kit.',
    // Dynamic so the AgentController "Search" toggle (request context `webSearch`) can switch
    // the agent into search-the-web mode. Static string otherwise.
    instructions: ({ requestContext }) =>
      requestContext.get('webSearch') === true
        ? baseInstructions + searchInstructions
        : baseInstructions,
    model: env.CHAT_MODEL,
    // Work-thread reports arrive through the notification inbox (lib/work-threads.ts
    // report). Deliver them at once instead of batching them into summaries, so the
    // report is in the chat (or the running turn) as soon as the thread ends.
    notifications: { deliveryPolicy: { sources: { 'work-thread': 'deliver' } } },
    // Native goal mechanism (flagship controller demo). Configuring `goal` auto-registers
    // the goal signal provider + the in-loop goal step: an objective set via
    // `agent.setObjective({ threadId })` is judged after each turn by this judge model,
    // and the agent keeps working until the judge passes it or the run budget (maxRuns)
    // is hit — emitting `goal_evaluation` events the web folds into a goal card. Inert
    // until an objective is set, so ordinary chats are unaffected. The judge defaults to
    // the chat model; a goal set over the built-in goal route overrides per-objective (judgeModelId /
    // maxRuns). Requires memory (below) + a thread/resource, which the controller supplies.
    goal: { judge: env.CHAT_MODEL },
    // Native multi-step task tracking (controller parity). One registration bundles the
    // four task tools (task_write/update/complete/check) AND the TaskStateProcessor that
    // keeps the list alive across turns — emitting `task_updated` → the <Task> element.
    // This gives the SINGLE-AGENT path task tracking too (the AgentController path also exposes
    // task tools via the controller; the agent's provider is the canonical source and
    // dedupes by tool id). Needs memory + a thread, which both paths supply.
    // timeSignals: Mastra's TimeSignalProvider, a <current-time> state signal in UTC and
    // the user's zone, updated hourly and appended to the thread (lib/turn-context.ts).
    signals: [new TaskSignalProvider(), timeSignals()],
    // The SHARED workspace (filesystem + sandbox + browser) so Mastra Studio surfaces it +
    // its tools on this registered agent (698.31), matching the official template. What it
    // carries follows the feature switches (lib/features.ts). It's a DynamicArgument so the UNGATED
    // Single-Agent /chat transport can opt OUT per request (it sets `noWorkspace` in the
    // request context) — otherwise that simple path would expose fs/shell tools with NO
    // approval — and so the AIMock suite (NODE_ENV=test) stays hermetic (the controller
    // controller supplies its own workspace there). In AgentController mode the controller shares
    // THIS same instance (getChatWorkspace), so it's not double-provisioned, and every tool
    // is HITL-gated there.
    workspace: ({ requestContext }) =>
      env.NODE_ENV !== 'test' && requestContext?.get('noWorkspace') !== true
        ? getChatWorkspace()
        : undefined,
    tools: chatTools(f),
    // Mastra Knowledge: the knowledge_* tools (search, read, list, page, note, pin), their
    // usage instructions, and pinned pages in context every turn. `scopes` gives every run
    // the org scope the synced pages live in; Memory adds the run's resource and thread.
    ...(f.knowledge ? { knowledge: chatKnowledge, scopes: [KNOWLEDGE_SCOPE] } : {}),
    // Default execution options applied to EVERY run: enable
    // Anthropic extended thinking so the model emits real `reasoning` parts (→ the
    // <Reasoning> element). Thinking requires temperature 1. Ignored by non-Anthropic
    // providers, so it's safe regardless of CHAT_MODEL.
    defaultOptions: {
      modelSettings: { temperature: 1 },
      providerOptions: {
        anthropic: { thinking: { type: 'enabled', budgetTokens: 1500 } },
      },
    },
    memory: createDefaultMemory(),
    scorers: liveScorers,
    // toolScopeProcessor: what a forked subagent run and a resumed Plan run are offered
    // (lib/tool-scope.ts). UserTimeZoneProcessor: puts the browser's zone on the user's
    // message, where the time signal below reads it. TurnContextProcessor: a project's own
    // per-turn context. promptCacheProcessors: Mastra's AnthropicCacheProcessor with
    // PROMPT_CACHE, last, so its marks cover the prompt the others built
    // (lib/turn-context.ts).
    inputProcessors: [
      ...defaultInputProcessors,
      toolScopeProcessor,
      new UserTimeZoneProcessor(),
      new TurnContextProcessor(),
      ...promptCacheProcessors(f.promptCache),
    ],
    outputProcessors: defaultOutputProcessors,
  });
}

export const chatAgent = createChatAgent();
