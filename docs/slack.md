# Use the chat agent in Slack

The chat agent can answer in Slack: in direct messages, and in a channel when someone
mentions it. It is the same agent as in the web chat, with the same tools and the same
approvals. It is off until you set Slack's two keys.

You need:

- An agent server (`packages/server`) that Slack can reach at a public `https` address, and
  that **stays on**. Serverless hosting won't do: see [What to know](#what-to-know).
- A Slack workspace where you may install apps. In some workspaces an admin has to approve
  the app first.

Do the steps in this order. Slack checks the address at the end, and the server can answer
that check only once it has the signing secret.

## 1. Make the Slack app

1. Open [api.slack.com/apps](https://api.slack.com/apps) and select **Create an app**, then
   **From a manifest**.
2. Choose your workspace.
3. Choose YAML and paste the file below, with `YOUR-SERVER` replaced **in both places** by
   your agent server's host name, for example `agents.example.com`. Use the agent server's
   address, not the website's.
4. Select **Create**.

```yaml
display_information:
  name: Chat Agent
  description: Answers in direct messages and when mentioned.
features:
  app_home:
    home_tab_enabled: false
    messages_tab_enabled: true
    messages_tab_read_only_enabled: false
  bot_user:
    display_name: Chat Agent
    always_online: true
oauth_config:
  scopes:
    bot:
      - app_mentions:read
      - channels:history
      - channels:read
      - chat:write
      - groups:history
      - groups:read
      - im:history
      - im:read
      - users:read
settings:
  event_subscriptions:
    request_url: https://YOUR-SERVER/api/agent-controllers/chat-agent-controller/channels/slack/webhook
    bot_events:
      - app_mention
      - message.channels
      - message.groups
      - message.im
  interactivity:
    is_enabled: true
    request_url: https://YOUR-SERVER/api/agent-controllers/chat-agent-controller/channels/slack/webhook
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

Change both names to what people should call the agent.

What the permissions are for:

| Permission | Why |
|---|---|
| `app_mentions:read`, `im:history`, `im:read` | Get mentions and direct messages |
| `channels:history`, `groups:history` | Get replies in a thread the agent is in, without a new mention, and read a thread's latest messages when it is first mentioned there |
| `channels:read`, `groups:read`, `users:read` | Look up the names of channels and people |
| `chat:write` | Reply, and show that it is working |

`groups:…` and `message.groups` are for private channels. Remove those three lines if the agent
shouldn't work there. Slack sends the server every message in the channels the agent has been
added to; the server answers only mentions and replies in its own threads.

## 2. Install it and copy the two keys

1. In the app's settings, open **Install App** and select **Install to Workspace**, then
   allow the permissions.
2. On **OAuth & Permissions**, copy the **Bot User OAuth Token**. It starts with `xoxb-`.
3. On **Basic Information**, under **App Credentials**, copy the **Signing Secret**.

Both are secrets. Keep them out of git and out of chat messages.

## 3. List who may use it

Only the people you list get answers. An empty list lets nobody in.

To find a person's member ID, open their profile in Slack, select the three dots, then **Copy
member ID**. It looks like `U012AB3CD`. A person who isn't on the list and writes to the agent
is told their own ID, so they can send it to you.

## 4. Set the keys on the agent server

```bash
# packages/server/.env, or your host's settings
SLACK_BOT_TOKEN=xoxb-…
SLACK_SIGNING_SECRET=…
SLACK_ALLOWED_USERS=U012AB3CD,U045EF6GH
```

Set these on the agent server only; the website doesn't use them. If your host asks, they are
needed when the server runs, not when it is built. Restart the server.

## 5. Let Slack check the address

1. In the app's settings, open **Event Subscriptions**. If the **Request URL** isn't marked
   **Verified**, select **Retry**, then **Save Changes**.
2. If Slack says the app has to be reinstalled, do that on **Install App**.

If the check fails:

| The address answers | Cause |
|---|---|
| 404 | The server runs without the two keys, or the address is the website's |
| 401 | The signing secret is another app's, or was copied wrong |
| Nothing | Slack can't reach the server: a private address, a firewall or no `https` |

## 6. Try it

1. Send the agent a direct message. It is under **Apps** in Slack's sidebar.
2. In a channel, add it with `/invite @Chat Agent`, then mention it. It answers in a thread.
   Replies in that thread need no mention.
3. Ask for something that needs approval, such as creating a file. A card with **Approve** and
   **Deny** appears. Only the person who asked can press them; anyone else's press does nothing.

## What to know

- **Keep one server running.** An approval still waiting when the server restarts is lost.
  Pressing its button then says so and runs nothing; ask again.
- **A new message withdraws a waiting approval.** Press the button before writing again in the
  same thread.
- **Each Slack thread is its own conversation**, apart from the web chat. A person's Slack
  conversations don't show in their web chat.
- When someone on the list first mentions the agent in an existing thread, it also reads the
  thread's latest messages, whoever wrote them.
- Everyone on the list uses the same agent with the same tools and files. Approvals decide what
  runs, so list only people you would give the web chat to.

Not available in Slack:

- The question card and the plan card. The agent asks, or shows its plan, in plain text.
- Work threads, schedules and image generation.
- Files people attach. The app doesn't ask for permission to read files, so the agent is told
  that a file couldn't be loaded.
- Group direct messages and slash commands.

## Turn it off

Remove `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` and restart. The address then answers 404.
To remove the agent from Slack too, delete the app at the bottom of its **Basic Information**
page.

## Try it from your own computer

Slack can't reach `localhost`, so open a tunnel to the server and use the tunnel's host name in
step 1:

```bash
pnpm dlx cloudflared tunnel --url http://localhost:4111
```

The tunnel makes the whole agent server public while it is open. Set `MASTRA_JWT_SECRET` first
([Users and auth](registry.md#users-and-auth)), and close the tunnel when you are done. Its address changes each time, and
both request URLs in the Slack app have to change with it.

## Add it to your own Mastra project

If you installed the chat from the [registry](registry.md) instead of cloning this repo, add the
Slack part to your **server** project. It is optional: nothing else installs it.

```bash
npx shadcn@latest add @mastra-chat-kit/chat-slack
```

It brings one file, `lib/slack-channel.ts`, and two packages: `@chat-adapter/slack`, and `chat`,
which Mastra uses too. Keep both at the same version (4.44.0 here), with one copy of `chat` in
the project; with two, the adapter doesn't match Mastra's types. npm does this by itself. With
pnpm, set it in the root `package.json` and install again:

```json
{ "pnpm": { "overrides": { "chat": "4.44.0" } } }
```

Then add a file beside your `lib` folder, for example `src/mastra/slack.ts`:

```ts
import type { AgentControllerChannelsConfig } from '@mastra/core/channels';
import type { Processor } from '@mastra/core/processors';
import { createSlackChannel } from './lib/slack-channel';

/** Tools whose cards can't be answered in Slack. Add your own that show only on a page. */
const HIDDEN = ['ask_user', 'submit_plan'];
const HOW_TO_ASK =
  'This conversation is in Slack. Ask any question in plain text in your reply and end your turn.';

/** Give this to your agent: `inputProcessors: [slackTools]`. The web chat is not changed. */
export const slackTools: Processor<'slack-tools'> = {
  id: 'slack-tools',
  processInputStep({ requestContext, tools, activeTools, systemMessages }) {
    const controller = requestContext?.get('controller') as { resourceId?: string } | undefined;
    if (!controller?.resourceId?.startsWith('channel:')) return {};
    const offered = (activeTools ?? Object.keys(tools ?? {})).filter((t) => !HIDDEN.includes(t));
    if (systemMessages.some((m) => m.content === HOW_TO_ASK)) return { activeTools: offered };
    return {
      activeTools: offered,
      systemMessages: [...systemMessages, { role: 'system', content: HOW_TO_ASK }],
    };
  },
};

/** Spread into your AgentController's options: `...slackOptions(process.env)`. */
export function slackOptions(env: Record<string, string | undefined>): {
  channels?: AgentControllerChannelsConfig;
} {
  const { SLACK_BOT_TOKEN: botToken, SLACK_SIGNING_SECRET: signingSecret } = env;
  if (!botToken || !signingSecret) return {};
  const allowedUsers = (env.SLACK_ALLOWED_USERS ?? '').split(',').map((id) => id.trim());
  return {
    channels: createSlackChannel({ botToken, signingSecret, allowedUsers: allowedUsers.filter(Boolean) }),
  };
}
```

Don't leave `slackTools` out: a question card can't be answered in Slack, and the conversation
stays silent after one.

Follow the steps above with your own controller's `id` in the address:
`/api/agent-controllers/<your controller's id>/channels/slack/webhook`.

---

Checked with `@mastra/core` 1.91.0 and `@chat-adapter/slack` 4.44.0.
