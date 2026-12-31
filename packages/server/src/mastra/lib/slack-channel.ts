import { createSlackAdapter } from '@chat-adapter/slack';
import {
  type AgentControllerChannelsConfig,
  type ChannelHandler,
  renderBuiltInToolEvent,
  type ToolDisplayFn,
} from '@mastra/core/channels';

/**
 * # Slack
 *
 * The chat agent in Slack direct messages and mentions, through the AgentController's
 * `channels` option, so it has the same agent, tools and approvals as the web chat. On
 * when SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET are set (lib/agent-controller.ts loads
 * this file only then). Slack posts its events to
 * `/api/agent-controllers/chat-agent-controller/channels/slack/webhook`, which carries no
 * JWT: the adapter checks Slack's signature on every request.
 *
 * What is set here, and why:
 * - Only the people in SLACK_ALLOWED_USERS get in. Every handler checks before calling
 *   Mastra's own, so nobody else starts a conversation or a model call.
 * - `toolApprovers: 'requester'`: Mastra's default lets anyone who sees a card approve it.
 * - Tool cards with buttons, never `toolDisplay: 'text'`: that turns approvals off for the
 *   Session's whole resource id.
 * - No `resolveResourceId`: Mastra then keys each Slack thread's Session and memory
 *   `channel:slack:…`, apart from every web user's.
 *
 * The tools left out of a Slack conversation are in lib/tool-scope.ts.
 *
 * Checked against @mastra/core 1.91: AgentControllerChannelsConfig and ChannelAdapterConfig
 * (channels/*.d.ts), and docs/references/reference-agents-channels.md. Keep
 * `@chat-adapter/slack` at the `chat` version core resolves (pnpm-lock.yaml): with a newer
 * adapter the types do not match.
 */
export type SlackChannelOptions = {
  botToken: string;
  signingSecret: string;
  /** Slack member IDs (U… or W…). Empty: nobody. */
  allowedUsers: readonly string[];
  /** The Slack API to call (tests). Defaults to Slack's own. */
  apiUrl?: string;
};

/** Thrown for a button whose approval is gone, so the person hears about it. */
class ExpiredApprovalError extends Error {
  constructor() {
    super('The approval is no longer waiting.');
    this.name = 'ExpiredApprovalError';
  }
}

export const EXPIRED_APPROVAL_TEXT =
  'That approval is no longer waiting, so nothing was run. Please ask again.';
export const ERROR_TEXT = 'Sorry, something went wrong. Please try again.';
export const TOOL_ERROR_TEXT = 'This step failed.';

/** What the thread sees for an error. Mastra logs the error itself. */
function formatError(error: Error): string {
  return error instanceof ExpiredApprovalError ? EXPIRED_APPROVAL_TEXT : ERROR_TEXT;
}

/**
 * Mastra's own tool cards, with the text of a failure left out: a tool's error can hold a
 * file path or a stack trace. The agent still reads the full error.
 */
export const slackToolDisplay: ToolDisplayFn = (event) => {
  // Undefined keeps Mastra's "Approved" / "Denied" in place of the card.
  if (event.kind === 'approved' || event.kind === 'denied') return undefined;
  const shown =
    event.kind === 'error'
      ? { ...event, error: undefined, errorText: TOOL_ERROR_TEXT }
      : event.kind === 'result' && event.isError
        ? { ...event, result: undefined, resultText: TOOL_ERROR_TEXT }
        : event;
  return { kind: 'post', message: renderBuiltInToolEvent(shown, 'cards') };
};

export function createSlackChannel(options: SlackChannelOptions): AgentControllerChannelsConfig {
  const allowed = new Set(options.allowedUsers);

  /** Mastra's handler for a listed person. Anyone else is ignored, or told once per ask. */
  const onlyAllowed =
    (tellThem: boolean): ChannelHandler =>
    async (thread, message, defaultHandler) => {
      const { userId, isBot } = message.author;
      if (allowed.has(userId)) return defaultHandler(thread, message);
      // Never answer a bot: two of them could go on forever.
      if (tellThem && isBot !== true) {
        await thread.post(
          `You aren't on the list of people who can use this assistant. Your Slack member ID is ${userId}.`,
        );
      }
    };

  return {
    adapters: {
      slack: {
        adapter: createSlackAdapter({
          botToken: options.botToken,
          signingSecret: options.signingSecret,
          ...(options.apiUrl ? { apiUrl: options.apiUrl } : {}),
        }),
        toolApprovers: 'requester',
        toolDisplay: slackToolDisplay,
        formatError,
      },
    },
    handlers: {
      onDirectMessage: onlyAllowed(true),
      onMention: onlyAllowed(true),
      // Other people's replies in a thread the agent is in.
      onSubscribedMessage: onlyAllowed(false),
      onSlashCommand: false,
      onAction: async (event, defaultHandler) => {
        if (allowed.has(event.user.userId)) await defaultHandler();
      },
    },
    // Mastra would mark the card "Approved" although nothing ran.
    onStaleToolApproval: () => {
      throw new ExpiredApprovalError();
    },
  };
}
