import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentController } from '@mastra/core/agent-controller';
import { Mastra } from '@mastra/core/mastra';
import { InMemoryStore } from '@mastra/core/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOT_USER,
  SIGNING_SECRET,
  type SlackPost,
  type StandInSlack,
  slackEvents,
  startStandInSlack,
} from '../helpers/stand-in-slack';

/**
 * Slack end to end (lib/slack-channel.ts): signed events in through the route Mastra
 * registers, the real AgentController on AIMock, and what a stand-in Slack was asked to
 * show. No Slack workspace and no model.
 */

const ANA = 'UANA';
const BEN = 'UBEN';
const EVE = 'UEVE';
const WEBHOOK = '/api/agent-controllers/chat-agent-controller/channels/slack/webhook';
const RUN_COMMAND = 'Workspace test: run a command';
const WRITE_FILE = 'Workspace test: write notes.txt';

type ModelRequest = { system: string; tools: string[]; body: string };

let root: string;
let slack: StandInSlack;
let controller: AgentController;
let storage: InMemoryStore;
let mastra: Mastra;
let requests: ModelRequest[];
let kit: ReturnType<typeof slackEvents>;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, check: () => T | undefined | false): Promise<T> {
  const start = Date.now();
  for (;;) {
    const found = check();
    if (found) return found;
    if (Date.now() - start > 6_000) {
      throw new Error(`never saw: ${what}\n${slack.posts.map((p) => p.shown).join('\n')}`);
    }
    await pause(25);
  }
}

const shown = (text: string) => until(text, () => slack.posts.find((p) => p.shown.includes(text)));
const approvalCard = (n = 1): Promise<SlackPost> =>
  until(`approval card ${n}`, () => slack.posts.filter((p) => p.buttons.length)[n - 1]);
const notesFile = () => path.join(root, 'notes.txt');

async function start({ allowed = [ANA, BEN], on = true } = {}) {
  const { createChatAgentController } = await import('../../src/mastra/lib/agent-controller');
  const { createSlackChannel } = await import('../../src/mastra/lib/slack-channel');
  const { chatAgent } = await import('../../src/mastra/agents/chat');
  const { getChatWorkspace } = await import('../../src/mastra/lib/workspace');
  storage = new InMemoryStore();
  controller = createChatAgentController({
    storage,
    workspace: getChatWorkspace(),
    ...(on
      ? {
          channels: createSlackChannel({
            botToken: 'xoxb-stand-in',
            signingSecret: SIGNING_SECRET,
            allowedUsers: allowed,
            apiUrl: slack.apiUrl,
          }),
        }
      : {}),
  });
  mastra = new Mastra({
    agents: { chat: chatAgent },
    agentControllers: { chat: controller },
    storage,
  });
  await controller.init();
  const route = slackRoute();
  if (!route) return;
  const handler = await route.createHandler({ mastra });
  kit = slackEvents(slack, (request) => handler({ req: { raw: request } }));
}

/** The Slack address on the server, if there is one. */
function slackRoute() {
  return (mastra.getServer()?.apiRoutes ?? []).find((r) => r.path === WEBHOOK) as
    | {
        // biome-ignore lint/suspicious/noExplicitAny: only the raw request is read
        createHandler(args: { mastra: Mastra }): Promise<(c: any) => Promise<Response>>;
      }
    | undefined;
}

const savedThreads = async () =>
  (await (await storage.getStore('memory'))?.listThreads({}))?.threads ?? [];

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'slack-channel-'));
  vi.resetModules();
  // Wired like the live app (as plan-mode.test.ts is): one workspace on the agent and here.
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('WORKSPACE_ROOT', root);
  slack = await startStandInSlack();
  requests = [];
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/v1/messages') && typeof init?.body === 'string') {
      const body = JSON.parse(init.body) as { tools?: { name: string }[]; system?: unknown };
      // The title generator's request carries no tools; only the agent's turns count.
      if (body.tools?.length) {
        requests.push({
          system: JSON.stringify(body.system),
          tools: body.tools.map((t) => t.name),
          body: init.body,
        });
      }
    }
    return realFetch(input, init);
  });
}, 60_000);

afterEach(async () => {
  await controller?.destroy();
  await slack.close();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('Slack', () => {
  it('has no address on the server without the channel', async () => {
    await start({ on: false });
    expect(slackRoute()).toBeUndefined();
    expect(controller.getChannels()).toBeNull();
  });

  it("is on the server's own controller only with Slack's keys set", async () => {
    const lib = '../../src/mastra/lib/agent-controller';
    vi.stubEnv('SLACK_BOT_TOKEN', '');
    vi.stubEnv('SLACK_SIGNING_SECRET', '');
    const off = await import(lib);
    controller = off.getChatAgentControllerInstance();
    expect(controller.getChannels()).toBeNull();
    await controller.destroy();

    vi.resetModules();
    vi.stubEnv('SLACK_BOT_TOKEN', 'xoxb-stand-in');
    vi.stubEnv('SLACK_SIGNING_SECRET', SIGNING_SECRET);
    vi.stubEnv('SLACK_ALLOWED_USERS', ` ${ANA}, ${BEN},`);
    const on = await import(lib);
    controller = on.getChatAgentControllerInstance();
    expect(Object.keys(controller.getChannels()?.adapters ?? {})).toEqual(['slack']);
    const { env } = await import('../../src/lib/env');
    expect(env.SLACK_ALLOWED_USERS).toEqual([ANA, BEN]);
  });

  it('answers a direct message, and the next one continues the conversation', async () => {
    await start();
    await kit.say(ANA, 'Slack test: which city?');
    const reply = await shown('Which city do you mean?');
    expect(reply.channel).toBe(`D${ANA}`);

    // The question came as text, so the next message is its answer.
    await kit.say(ANA, 'Slack test: Oslo');
    expect((await shown('Oslo it is.')).threadTs).toBe(reply.threadTs);
    expect(requests.at(-1)?.body).toContain('Which city do you mean?');
    expect(await savedThreads()).toHaveLength(1);
  });

  it('answers a mention in its own thread, and a reply there needs no mention', async () => {
    await start();
    const { ts } = await kit.say(ANA, `<@${BOT_USER}> Slack test: which city?`, {
      channel: 'CGENERAL',
    });
    const reply = await shown('Which city do you mean?');
    expect(reply).toMatchObject({ channel: 'CGENERAL', threadTs: ts });

    await kit.say(ANA, 'Slack test: Oslo', { channel: 'CGENERAL', threadTs: ts });
    expect(await shown('Oslo it is.')).toMatchObject({ channel: 'CGENERAL', threadTs: ts });
    expect(requests.at(-1)?.body).toContain('Which city do you mean?');

    // Another thread is another conversation.
    await kit.say(BEN, `<@${BOT_USER}> Slack test: Oslo`, { channel: 'CGENERAL' });
    await until('a third turn', () => requests.length === 3);
    expect(requests[2]?.body).not.toContain('Which city do you mean?');
  });

  it('starts nothing for a person who is not on the list', async () => {
    await start();
    await kit.say(EVE, 'Hello');
    expect((await shown("aren't on the list")).shown).toContain(EVE);
    await kit.say(EVE, `<@${BOT_USER}> Hello`, { channel: 'CGENERAL' });
    await until('a second note', () => slack.posts.length === 2);
    await pause(300);
    expect(requests).toEqual([]);
    expect(await savedThreads()).toEqual([]);

    // Nor when they reply in a thread the agent is in.
    const { ts } = await kit.say(ANA, `<@${BOT_USER}> Slack test: which city?`, {
      channel: 'CGENERAL',
    });
    await shown('Which city do you mean?');
    await kit.say(EVE, 'Slack test: Oslo', { channel: 'CGENERAL', threadTs: ts });
    await pause(500);
    expect(requests).toHaveLength(1);
  });

  it('lets nobody in when the list is empty', async () => {
    await start({ allowed: [] });
    await kit.say(ANA, 'Hello');
    await shown("aren't on the list");
    await pause(300);
    expect(requests).toEqual([]);
    expect(await savedThreads()).toEqual([]);
  });

  it('refuses a request without a valid Slack signature', async () => {
    await start();
    const { response } = await kit.say(ANA, 'Hello', { secret: 'someone-else' });
    expect(response.status).toBe(401);
    await pause(300);
    expect(requests).toEqual([]);
    expect(slack.posts).toEqual([]);
  });

  it("answers Slack's check of the address, with the right signing secret only", async () => {
    await start();
    expect(await (await kit.verifyAddress('abc')).json()).toEqual({ challenge: 'abc' });
    expect((await kit.verifyAddress('abc', 'wrong')).status).toBe(401);
  });

  it("is where the guide's Slack app file sends events and button presses", () => {
    const guide = readFileSync(new URL('../../../../docs/slack.md', import.meta.url), 'utf8');
    const appFile = guide.match(/```yaml\n([\s\S]*?)```/)?.[1] ?? '';
    const addresses = [...appFile.matchAll(/request_url: https:\/\/YOUR-SERVER(\S+)/g)];
    expect(addresses.map((m) => m[1])).toEqual([WEBHOOK, WEBHOOK]);
  });

  it('runs a risky tool only once approved', async () => {
    await start();
    await kit.say(ANA, WRITE_FILE);
    const card = await approvalCard();
    expect(card.buttons.map((b) => b.action_id?.split(':')[0])).toEqual([
      'tool_approve',
      'tool_deny',
    ]);
    expect(existsSync(notesFile())).toBe(false);

    await kit.press(ANA, card, 'approve');
    await shown('Wrote notes.txt.');
    expect(existsSync(notesFile())).toBe(true);
  });

  it('does not run a denied tool', async () => {
    await start();
    await kit.say(ANA, WRITE_FILE);
    const card = await approvalCard();
    await kit.press(ANA, card, 'deny');
    await until('the card to change', () =>
      slack.posts.find((p) => p.method === 'chat.update' && p.ts === card.ts),
    );
    // The turn goes on, told of the denial.
    await until('the next step', () => requests.length === 2);
    await pause(300);
    expect(existsSync(notesFile())).toBe(false);
  });

  it("ignores anyone else's press, then takes the asker's", async () => {
    await start();
    await kit.say(ANA, `<@${BOT_USER}> ${WRITE_FILE}`, { channel: 'CGENERAL' });
    const card = await approvalCard();
    // Ben is on the list, Eve is not.
    await kit.press(BEN, card, 'approve');
    await kit.press(EVE, card, 'approve');
    await pause(700);
    expect(existsSync(notesFile())).toBe(false);
    expect(slack.posts.filter((p) => p.ts === card.ts)).toHaveLength(1);

    await kit.press(ANA, card, 'approve');
    await until('the file', () => existsSync(notesFile()));
  });

  it('withdraws a waiting approval when another message arrives', async () => {
    const { EXPIRED_APPROVAL_TEXT } = await import('../../src/mastra/lib/slack-channel');
    await start();
    const { ts } = await kit.say(ANA, `<@${BOT_USER}> ${WRITE_FILE}`, { channel: 'CGENERAL' });
    const card = await approvalCard();
    await kit.say(BEN, 'Slack test: Oslo', { channel: 'CGENERAL', threadTs: ts });
    await shown('Oslo it is.');
    await kit.press(ANA, card, 'approve');
    await shown(EXPIRED_APPROVAL_TEXT);
    expect(existsSync(notesFile())).toBe(false);
  });

  it("says so when an approval is gone, and doesn't mark it approved", async () => {
    const { EXPIRED_APPROVAL_TEXT } = await import('../../src/mastra/lib/slack-channel');
    await start();
    await kit.say(ANA, WRITE_FILE);
    const card = await approvalCard();
    // As after a restart: the Session that held the approval is gone.
    const [thread] = await savedThreads();
    await controller.deleteSession({ sessionId: thread?.resourceId ?? '' });
    await kit.press(ANA, card, 'approve');
    await shown(EXPIRED_APPROVAL_TEXT);
    expect(slack.posts.filter((p) => p.ts === card.ts)).toHaveLength(1);
    expect(existsSync(notesFile())).toBe(false);
  });

  it("leaves the same person's web chat as it was", async () => {
    await start();
    const { AUTO_ALLOWED_TOOLS } = await import('../../src/mastra/lib/tool-categories');
    const web = await controller.createSession({ id: ANA, resourceId: ANA });
    for (const tool of AUTO_ALLOWED_TOOLS) web.grantTool(tool);
    await web.thread.create({ title: 'web' });
    const webThread = web.thread.requireId();

    await kit.say(ANA, RUN_COMMAND);
    await kit.press(ANA, await approvalCard(), 'approve');
    await shown('Ran the command.');
    expect(web.thread.getId()).toBe(webThread);

    const asked: string[] = [];
    web.subscribe((e) => {
      if (e.type !== 'tool_approval_required') return;
      asked.push(e.toolName);
      web.respondToToolApproval({ decision: 'decline', toolCallId: e.toolCallId });
    });
    const before = requests.length;
    await web.sendMessage({ content: RUN_COMMAND });
    expect(asked).toEqual(['mastra_workspace_execute_command']);
    // The web chat still has the tools Slack goes without, and none of Slack's instructions.
    expect(requests[before]?.tools).toEqual(expect.arrayContaining(['ask_user', 'submit_plan']));
    expect(requests[before]?.system).not.toContain('This conversation is in a chat app');
  });

  it('offers no question or plan tool, on the first step or after an approval', async () => {
    await start();
    const { CHANNEL_HIDDEN_TOOLS } = await import('../../src/mastra/lib/tool-categories');
    await kit.say(ANA, RUN_COMMAND);
    await kit.press(ANA, await approvalCard(), 'approve');
    await shown('Ran the command.');
    expect(requests).toHaveLength(2);
    for (const { tools, system } of requests) {
      expect(tools).toContain('mastra_workspace_execute_command');
      expect(tools.filter((name) => CHANNEL_HIDDEN_TOOLS.includes(name))).toEqual([]);
      // Each set of instructions once: adding ours repeats nothing.
      expect(system.split('This conversation is in a chat app')).toHaveLength(2);
      expect(system.split('You are a helpful, concise assistant.')).toHaveLength(2);
    }
  });

  it('shows a plain message for an error, with no details', async () => {
    const { ERROR_TEXT, TOOL_ERROR_TEXT } = await import('../../src/mastra/lib/slack-channel');
    await start();
    await kit.say(ANA, 'Monitor audit: crash this run.');
    await shown(ERROR_TEXT);

    await kit.say(BEN, 'Slack test: read a missing file');
    await kit.press(BEN, await approvalCard(), 'approve');
    await shown(TOOL_ERROR_TEXT);
    await shown("I couldn't read it.");
    const everything = slack.posts.map((p) => p.shown).join('\n');
    expect(everything).not.toContain('The mock model crashed');
    expect(everything).not.toContain(root);
    expect(everything).not.toMatch(/ENOENT|\bat .+:\d+:\d+/);
  });
});
