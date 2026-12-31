import type {
  ProcessInputStepArgs,
  ProcessInputStepResult,
  Processor,
} from '@mastra/core/processors';
import { CHANNEL_HIDDEN_TOOLS, FORKED_RUN_TOOLS } from './tool-categories';

/** Added to the instructions in a chat app: they tell the agent to always ask through ask_user. */
export const CHANNEL_INSTRUCTIONS =
  'This conversation is in a chat app, not the web chat. ask_user, submit_plan, threads, schedules and image generation are not available here, whatever your other instructions say. When you need something from the person, ask one short question in plain text in your reply and end your turn; their next message is the answer. When the work needs a plan first, write the plan in your reply and ask whether to go ahead.';

/**
 * Whether a resource id is a chat app's thread. Mastra keys those `channel:<app>:<thread>`
 * when no `resolveResourceId` is given (AgentControllerChannels, core 1.91).
 */
export function isChannelResource(resourceId: unknown): boolean {
  return typeof resourceId === 'string' && resourceId.startsWith('channel:');
}

/**
 * # Which tools a run is offered
 *
 * An input processor on the chat agent, for two kinds of run.
 *
 * A conversation in a chat app (lib/slack-channel.ts) is not offered CHANNEL_HIDDEN_TOOLS,
 * and is told how to ask without them.
 *
 * A forked subagent run gets only the tools that need no approval. The AgentController runs a forked subagent as the
 * chat agent itself, with `requireToolApproval: false` and no allowlist, so every tool it
 * is offered would run without an approval card. `processInputStep` limits it to
 * FORKED_RUN_TOOLS (Mastra's per-step `activeTools`): nothing that edits, runs commands,
 * deletes or acts on a web page. A forked run is detected from its memory thread, which
 * the controller creates with `metadata.forkedSubagent: true` (`cloneThreadForFork`).
 *
 * It used to re-apply Plan mode's allowlist to a run resumed after an approval too. Mastra
 * fixed that itself (mastra-ai/mastra#27864 and #27911, Oct 2026), and
 * tests/integration/plan-mode.test.ts checks the resumed step's tools without this.
 *
 * Outside the controller (Studio, the REST/A2A/MCP routes) there is no `controller`
 * context, and it does nothing.
 */
export class ToolScopeProcessor implements Processor<'tool-scope'> {
  readonly id = 'tool-scope';
  readonly description = 'Limits the tools of forked subagent runs and chat app conversations.';

  constructor(private readonly forkedTools: readonly string[] = FORKED_RUN_TOOLS) {}

  processInputStep({
    requestContext,
    tools,
    activeTools,
    systemMessages,
  }: ProcessInputStepArgs): ProcessInputStepResult {
    const controller = requestContext?.get('controller') as { resourceId?: string } | undefined;
    if (!controller) return {};
    const memory = requestContext?.get('MastraMemory') as
      | { thread?: { metadata?: Record<string, unknown> } }
      | undefined;
    const forked = memory?.thread?.metadata?.forkedSubagent === true;
    const channel = isChannelResource(controller.resourceId);
    if (!forked && !channel) return {};
    const offered = (activeTools ?? Object.keys(tools ?? {})).filter(
      (name) =>
        (!forked || this.forkedTools.includes(name)) &&
        (!channel || !CHANNEL_HIDDEN_TOOLS.includes(name)),
    );
    // What a step adds is still there on the next one, so it is added once.
    const told = systemMessages.some((m) => m.content === CHANNEL_INSTRUCTIONS);
    if (!channel || told) return { activeTools: offered };
    return {
      activeTools: offered,
      systemMessages: [...systemMessages, { role: 'system', content: CHANNEL_INSTRUCTIONS }],
    };
  }
}

/** The chat agent's tool scope (lib/agent-controller.ts). */
export const toolScopeProcessor = new ToolScopeProcessor();
