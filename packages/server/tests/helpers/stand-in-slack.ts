import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for Slack: a local server that answers the Web API calls the adapter makes
 * and keeps what was posted, and helpers that send the kit the events Slack would, signed
 * the way Slack signs them.
 */

type Block = { elements?: Button[] };
type Button = { action_id?: string; value?: string };
export type SlackPost = {
  method: 'chat.postMessage' | 'chat.update';
  channel: string;
  threadTs: string | undefined;
  /** The message's own id: chat.update names the message it replaces. */
  ts: string;
  /** Everything the message shows: its text and its blocks. */
  shown: string;
  buttons: Button[];
};

export const BOT_USER = 'UBOT';
export const SIGNING_SECRET = 'stand-in-signing-secret';

export async function startStandInSlack() {
  const posts: SlackPost[] = [];
  let count = 0;
  const nextTs = () => `1700000000.${String(++count).padStart(6, '0')}`;

  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const method = (req.url ?? '').split('/').pop() ?? '';
      const body: Record<string, string> = raw.startsWith('{')
        ? JSON.parse(raw)
        : Object.fromEntries(new URLSearchParams(raw));
      const ts = method === 'chat.update' ? (body.ts ?? '') : nextTs();
      if (method === 'chat.postMessage' || method === 'chat.update') {
        const blocks: Block[] =
          typeof body.blocks === 'string' ? JSON.parse(body.blocks) : (body.blocks ?? []);
        posts.push({
          method,
          channel: body.channel ?? '',
          threadTs: body.thread_ts,
          ts,
          shown: `${body.markdown_text ?? body.text ?? ''} ${JSON.stringify(blocks)}`,
          buttons: blocks.flatMap((b) => b.elements ?? []).filter((e) => e.action_id),
        });
      }
      res.setHeader('content-type', 'application/json');
      const user = { id: body.user, name: body.user, real_name: body.user, profile: {} };
      res.end(
        JSON.stringify({
          ok: true,
          team_id: 'T1',
          user_id: BOT_USER,
          bot_id: 'B1',
          user: method === 'users.info' ? user : 'kit',
          ts,
          channel: method.startsWith('conversations.')
            ? { id: body.channel, name: 'general' }
            : body.channel,
          messages: [],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`,
    posts,
    nextTs,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export type StandInSlack = Awaited<ReturnType<typeof startStandInSlack>>;

/** Sends the kit's Slack address what Slack would send it. */
export function slackEvents(slack: StandInSlack, webhook: (req: Request) => Promise<Response>) {
  const send = (body: string, contentType: string, secret = SIGNING_SECRET) => {
    const time = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret).update(`v0:${time}:${body}`).digest('hex');
    return webhook(
      new Request('http://kit.test/webhook', {
        method: 'POST',
        headers: {
          'content-type': contentType,
          'x-slack-request-timestamp': time,
          'x-slack-signature': `v0=${signature}`,
        },
        body,
      }),
    );
  };

  /** A message. Channels start with C, direct messages with D. Returns its id. */
  async function say(
    user: string,
    text: string,
    opts: { channel?: string; threadTs?: string; secret?: string } = {},
  ) {
    const channel = opts.channel ?? `D${user}`;
    const direct = channel.startsWith('D');
    const ts = slack.nextTs();
    const response = await send(
      JSON.stringify({
        type: 'event_callback',
        team_id: 'T1',
        event_id: `E${ts}`,
        event: {
          type: text.includes(`<@${BOT_USER}>`) && !direct ? 'app_mention' : 'message',
          channel_type: direct ? 'im' : 'channel',
          channel,
          user,
          text,
          ts,
          team: 'T1',
          ...(opts.threadTs ? { thread_ts: opts.threadTs } : {}),
        },
      }),
      'application/json',
      opts.secret,
    );
    return { ts, response };
  }

  /** Someone presses a card's Approve or Deny. */
  function press(user: string, card: SlackPost, which: 'approve' | 'deny') {
    const button = card.buttons.find((b) => b.action_id?.startsWith(`tool_${which}:`));
    if (!button) throw new Error(`the card has no ${which} button`);
    const payload = {
      type: 'block_actions',
      team: { id: 'T1' },
      user: { id: user, username: user, name: user },
      channel: { id: card.channel, name: 'general' },
      message: { ts: card.ts, thread_ts: card.threadTs },
      container: {
        type: 'message',
        message_ts: card.ts,
        channel_id: card.channel,
        thread_ts: card.threadTs,
      },
      actions: [{ type: 'button', ...button, action_ts: slack.nextTs() }],
      trigger_id: `trigger-${slack.nextTs()}`,
    };
    return send(
      `payload=${encodeURIComponent(JSON.stringify(payload))}`,
      'application/x-www-form-urlencoded',
    );
  }

  /** Slack's check of the address, when the app is set up. */
  const verifyAddress = (challenge: string, secret?: string) =>
    send(JSON.stringify({ type: 'url_verification', challenge }), 'application/json', secret);

  return { say, press, verifyAddress };
}
