import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * The single agent through the website's proxy and the server's guard, as wired in
 * instrumentation.ts and packages/server/src/mastra/index.ts. It has no screen yet.
 */

const A = '/api/mastra/agents/assistant';

test('the assistant waits before saving a note, and saves it once approved', async ({
  request,
}) => {
  const mine = { resourceId: 'me', threadId: randomUUID() };
  const query = new URLSearchParams(mine);
  const waiting = async () => {
    const res = await request.get(`${A}/suspended-runs?${query}`);
    expect(res.status()).toBe(200);
    const { runs } = (await res.json()) as { runs: { toolCalls: { toolName: string }[] }[] };
    return runs.flatMap((run) => run.toolCalls.map((call) => call.toolName));
  };

  const sent = await request.post(`${A}/send-message`, {
    data: { ...mine, message: 'Save a note: buy oat milk.' },
  });
  expect(sent.status()).toBe(200);
  await expect.poll(waiting).toEqual(['save_note']);

  const approved = await request.post(`${A}/send-tool-approval`, {
    data: { ...mine, toolCallId: 'toolu_note_save', approved: true },
  });
  expect(approved.status()).toBe(200);
  await expect.poll(waiting).toEqual([]);
});

test('the website opens nothing else on the server', async ({ request }) => {
  const data = { resourceId: 'me', threadId: randomUUID(), message: 'Hello', messages: 'Hello' };
  for (const path of [
    '/api/mastra/agents/chat/send-message',
    `${A}/stream`,
    `${A}/tools/save_note/execute`,
    '/api/mastra/tools/save_note/execute',
    // Decoded by Next to `../../tools/save_note/execute`.
    '/api/mastra/agent-controller/chat/..%2F..%2Ftools%2Fsave_note%2Fexecute',
    `${A}/..%2F..%2Ftools%2Fsave_note%2Fexecute`,
  ]) {
    expect((await request.post(path, { data })).status(), path).toBe(404);
  }
  const optedOut = await request.post(`${A}/send-message`, {
    data: { ...data, ifIdle: { streamOptions: { requireToolApproval: false } } },
  });
  expect(optedOut.status()).toBe(400);
});
