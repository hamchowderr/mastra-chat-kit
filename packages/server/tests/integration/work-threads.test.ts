import type { AgentController } from '@mastra/core/agent-controller';
import { afterEach, describe, expect, it } from 'vitest';
import { chatAgent } from '../../src/mastra/agents/chat';
import {
  AUTO_ALLOWED_TOOLS,
  createChatAgentController,
  getWorkThreads,
} from '../../src/mastra/lib/agent-controller';
import { speakersOf } from '../../src/mastra/lib/group-threads';
import { getSharedStore } from '../../src/mastra/lib/storage';
import { WORK_THREAD_KEY, workThreadOf } from '../../src/mastra/lib/work-thread-info';
import {
  LIST_THREADS_TOOL,
  MAX_THREAD_HOPS,
  MESSAGE_THREAD_TOOL,
  READ_THREAD_TOOL,
  SUGGEST_THREADS_TOOL,
  THREAD_HOPS_KEY,
} from '../../src/mastra/lib/work-thread-steering';
import { createWorkThreads, REPORT_SOURCE, workSessionId } from '../../src/mastra/lib/work-threads';

/**
 * Work threads end to end through AIMock (fixtures/chat.json, "WORK THREADS"): the main
 * chat's agent calls start_thread, the thread runs the brief on a Session of its own, and
 * its outcome lands in the main chat as a notification (Mastra's inbox, persisted into the
 * idle chat), with no model call for it.
 *
 * The controller runs on the shared libSQL store, as it does live: a report is stored by
 * the chat agent's Memory, so the chat must be in the same store. Resource ids are made
 * unique per run because that store outlives the run.
 */

const unique = (name: string) => `${name}-${globalThis.crypto.randomUUID().slice(0, 8)}`;
/** A thread's id, the same all through this run: the database may hold an earlier run's. */
const RUN = unique('run');
const runId = (name: string) => `${name}-${RUN}`;

/** A stored message's text: a saved reply's text parts, or a signal's. */
function textOf(m: { content: { parts?: unknown[] } }): string {
  return (m.content.parts ?? [])
    .map((p) => ((p as { type?: string }).type === 'text' ? (p as { text: string }).text : ''))
    .join('');
}

/** Whether a stored message is a work-thread report (a notification from REPORT_SOURCE). */
function isReport(m: { role: string; content: { metadata?: unknown } }): boolean {
  const signal = (
    m.content.metadata as { signal?: { type?: string; attributes?: { source?: unknown } } }
  )?.signal;
  return (
    m.role === 'signal' &&
    signal?.type === 'notification' &&
    signal.attributes?.source === REPORT_SOURCE
  );
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

let controller: AgentController | undefined;
afterEach(async () => {
  await controller?.destroy();
  controller = undefined;
});

async function setup(resourceId: string) {
  const storage = getSharedStore();
  controller = createChatAgentController({ storage, resourceId, browser: null });
  await controller.init();
  const session = await controller.createSession({ resourceId });
  // As getChatSession does: start_thread is one of the tools that never asks.
  for (const tool of AUTO_ALLOWED_TOOLS) session.grantTool(tool);
  await session.thread.create({ title: 'main' });
  const memory = await storage.getStore('memory');
  if (!memory) throw new Error('no memory store');
  const mainThreadId = session.thread.requireId();
  const threads = async () =>
    (await memory.listThreads({ filter: { resourceId } })).threads.filter((t) => workThreadOf(t));
  // The main chat's replies and the reports it received.
  const mainTexts = async () =>
    (await memory.listMessages({ threadId: mainThreadId })).messages
      .filter((m) => m.role === 'assistant' || isReport(m))
      .map(textOf);
  return { session, mainThreadId, threads, mainTexts, controller, storage, memory };
}

describe('work threads (AIMock)', () => {
  it('starts a thread that runs on its own and reports back when done', async () => {
    const { session, mainThreadId, threads, mainTexts } = await setup(unique('u-work-done'));

    const ends: unknown[] = [];
    const unsubscribe = session.subscribe((e) => {
      if (e.type === 'agent_end') ends.push(e.reason);
    });
    await session.sendMessage({ content: 'Start a thread to plan the spring newsletter.' });
    unsubscribe();
    // Starting the thread did not cut the main chat's own run short.
    expect(ends).toEqual(['complete']);

    const [work] = await threads();
    expect(work?.title).toBe('Spring newsletter plan');
    expect(workThreadOf(work)?.parentThreadId).toBe(mainThreadId);
    // The user's own Session stays on the main chat.
    expect(session.thread.getId()).toBe(mainThreadId);

    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done');
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('is done')));
    const report = (await mainTexts()).find((t) => t.includes('is done')) ?? '';
    expect(report).toContain(`(#thread=${work?.id})`);
    // The thread's own last reply, copied without a model call.
    expect(report).toContain('Subject: Spring is here.');
    // Its row in the list leads with the start of that reply.
    const latest = workThreadOf((await threads())[0])?.latest ?? '';
    expect(latest.length).toBeGreaterThan(0);
    expect(report).toContain(latest.replace(/…$/, ''));
  });

  it('reports a thread that stops for an approval, then finishes once approved', async () => {
    const resourceId = unique('u-work-approve');
    const { session, threads, mainTexts, controller } = await setup(resourceId);

    await session.sendMessage({ content: 'Start a thread to check the weather in Oslo.' });
    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'needs_you');
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('needs you')));
    expect((await mainTexts()).find((t) => t.includes('needs you'))).toContain('getWeather');
    expect(workThreadOf((await threads())[0])?.latest).toBe(
      'Waiting for your OK to run getWeather',
    );

    // The gate is answered on the thread's own Session, as /approve does with a threadId.
    const [work] = await threads();
    const workThreads = getWorkThreads(controller);
    const workSession = await workThreads?.sessionForThread(work?.id ?? '', resourceId);
    expect(workSession).toBeDefined();
    expect(workSession).not.toBe(session);
    const [gate] = [...(workSession?.displayState.get().pendingApprovals.values() ?? [])];
    expect(gate?.toolName).toBe('getWeather');
    expect(
      workSession?.respondToToolApproval({
        decision: 'approve',
        toolCallId: gate?.toolCallId ?? '',
      }),
    ).toEqual({ accepted: true });

    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done');
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('is done')));
  });

  it('gives no session for a thread that is not a work thread of that user', async () => {
    const resourceId = unique('u-work-scope');
    const { mainThreadId, controller } = await setup(resourceId);
    const workThreads = getWorkThreads(controller);
    expect(await workThreads?.sessionForThread(mainThreadId, resourceId)).toBeUndefined();
    expect(await workThreads?.sessionForThread('no-such-thread', resourceId)).toBeUndefined();
  });

  it("keeps the host's untrusted mark, screens the report, and lets an idle thread go", async () => {
    const resourceId = unique('u-work-host');
    const { mainThreadId, threads, mainTexts, controller, storage } = await setup(resourceId);
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      startsUntrusted: () => true,
      screenReport: (text, thread) => (thread.untrusted ? `[screened] ${text}` : text),
      idleMs: 20,
    });

    const { threadId } = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
    });
    expect(workThreadOf((await threads())[0])?.untrusted).toBe(true);
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('is done')));
    expect((await mainTexts()).find((t) => t.includes('is done'))).toContain(
      '[screened] Subject: Spring is here.',
    );

    // Done and idle: its Session is torn down, and opening the thread makes a new one.
    await waitFor(
      async () => (await controller.getSession(workSessionId(resourceId, threadId))) === undefined,
    );
    const reopened = await workThreads.sessionForThread(threadId, resourceId);
    expect(reopened?.thread.getId()).toBe(threadId);
  });

  it("runs a thread as the agent it was given, in that agent's mode", async () => {
    const resourceId = unique('u-work-agent');
    const { mainThreadId, threads, controller, storage } = await setup(resourceId);
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      agents: [
        { id: 'helper', name: 'Helper', description: 'Does general work.', modeId: 'chat' },
        { id: 'planner', name: 'Planner', description: 'Plans before acting.', modeId: 'plan' },
      ],
    });
    const planner = { id: 'planner', name: 'Planner', description: '', modeId: 'plan' };
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
      agent: planner,
    });
    expect(started.agent).toBe('Planner');
    expect(workThreadOf((await threads())[0])?.agent).toEqual({ id: 'planner', name: 'Planner' });
    const session = await controller.getSession(workSessionId(resourceId, started.threadId));
    expect(session?.mode.get()).toBe('plan');
    await waitFor(async () => workThreadOf((await threads())[0])?.status !== 'working');
    // The main chat's own Session keeps its mode.
    expect((await controller.getSession(resourceId))?.mode.get()).toBe('chat');
  });

  it('runs a group thread: named members reply in turn, then the lead is back in front', async () => {
    const resourceId = unique('u-work-group');
    const { mainThreadId, threads, controller, storage, memory } = await setup(resourceId);
    const helper = { id: 'helper', name: 'Helper', description: 'General work.', modeId: 'chat' };
    const planner = { id: 'planner', name: 'Planner', description: 'Plans.', modeId: 'plan' };
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      agents: [helper, planner],
    });
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Newsletter name',
      brief: '@Planner @Helper Name the spring newsletter.',
      members: [helper, planner],
    });
    const speakers = async () =>
      speakersOf((await memory.getThreadById({ threadId: started.threadId }))?.metadata).map(
        ([, agentId]) => agentId,
      );
    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done');
    // Planner was named first, so it answered first; then Helper, as the message asked.
    expect(await speakers()).toEqual(['planner', 'helper']);
    expect(workThreadOf((await threads())[0])?.members).toEqual([
      { id: 'helper', name: 'Helper' },
      { id: 'planner', name: 'Planner' },
    ]);
    const session = await controller.getSession(workSessionId(resourceId, started.threadId));
    expect(session?.mode.get()).toBe('chat');
  });

  it('lets a group member pass the turn to another', async () => {
    const resourceId = unique('u-work-group-pass');
    const { mainThreadId, threads, controller, storage, memory } = await setup(resourceId);
    const helper = { id: 'helper', name: 'Helper', description: 'General work.', modeId: 'chat' };
    const planner = { id: 'planner', name: 'Planner', description: 'Plans.', modeId: 'plan' };
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      agents: [helper, planner],
    });
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Pass it on',
      brief: 'Group: keep passing this along.',
      members: [helper, planner],
    });
    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done', 30_000);
    const meta = (await memory.getThreadById({ threadId: started.threadId }))?.metadata;
    // The lead answered and passed to Planner. Plan mode's allowlist has no pass_turn, so
    // Planner's reply ends it.
    expect(speakersOf(meta).map(([, agentId]) => agentId)).toEqual(['helper', 'planner']);
  });

  it('stops a group at the reply cap, however many members were named', async () => {
    const resourceId = unique('u-work-group-cap');
    const { mainThreadId, threads, controller, storage, memory } = await setup(resourceId);
    const helper = { id: 'helper', name: 'Helper', description: 'General work.', modeId: 'chat' };
    const planner = { id: 'planner', name: 'Planner', description: 'Plans.', modeId: 'plan' };
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      agents: [helper, planner],
      maxGroupReplies: 1,
    });
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Capped',
      brief: '@Planner @Helper Name the spring newsletter.',
      members: [helper, planner],
    });
    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done');
    const meta = (await memory.getThreadById({ threadId: started.threadId }))?.metadata;
    expect(speakersOf(meta).map(([, agentId]) => agentId)).toEqual(['planner']);
  });

  it('opens a thread from before agents in the first agent offered', async () => {
    const resourceId = unique('u-work-legacy');
    const { mainThreadId, controller, storage, memory } = await setup(resourceId);
    const now = new Date();
    await memory.saveThread({
      thread: {
        id: runId('legacy'),
        resourceId,
        title: 'Old work',
        createdAt: now,
        updatedAt: now,
        metadata: {
          [WORK_THREAD_KEY]: { parentThreadId: mainThreadId, title: 'Old work', status: 'done' },
        },
      },
    });
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      agents: [{ id: 'planner', name: 'Planner', description: 'Plans.', modeId: 'plan' }],
    });
    const session = await workThreads.sessionForThread(runId('legacy'), resourceId);
    expect(session?.mode.get()).toBe('plan');
  });

  it('marks threads an earlier process left working or waiting as stopped', async () => {
    const resourceId = unique('u-work-recover');
    const { mainThreadId, threads, controller, storage, memory } = await setup(resourceId);
    const now = new Date();
    for (const [id, status] of [
      [runId('w-working'), 'working'],
      [runId('w-waiting'), 'needs_you'],
      [runId('w-done'), 'done'],
    ] as const) {
      await memory.saveThread({
        thread: {
          id,
          resourceId,
          title: id,
          createdAt: now,
          updatedAt: now,
          metadata: { [WORK_THREAD_KEY]: { parentThreadId: mainThreadId, title: id, status } },
        },
      });
    }
    await createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
    }).recover();
    const statuses = Object.fromEntries(
      (await threads()).map((t) => [t.id, workThreadOf(t)?.status]),
    );
    expect(statuses).toEqual({
      [runId('w-working')]: 'stopped',
      [runId('w-waiting')]: 'stopped',
      [runId('w-done')]: 'done',
    });
  });

  it('queues a thread past the limit and starts it when a slot frees', async () => {
    const resourceId = unique('u-work-queue');
    const { mainThreadId, threads, mainTexts, controller, storage, memory } =
      await setup(resourceId);
    const now = new Date();
    const busy = { parentThreadId: mainThreadId, title: 'Busy', status: 'working' };
    await memory.saveThread({
      thread: {
        id: runId('w-busy'),
        resourceId,
        title: 'Busy',
        createdAt: now,
        updatedAt: now,
        metadata: { [WORK_THREAD_KEY]: busy },
      },
    });
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      maxWorking: 1,
    });
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
    });
    expect(started.status).toBe('queued');
    const queued = async () =>
      workThreadOf((await threads()).find((t) => t.id === started.threadId));
    expect((await queued())?.status).toBe('queued');
    // Nothing runs for it until a slot frees.
    expect(await controller.getSession(workSessionId(resourceId, started.threadId))).toBe(
      undefined,
    );
    await workThreads.drain(resourceId);
    expect((await queued())?.status).toBe('queued');

    await memory.updateThreadMetadata({
      id: runId('w-busy'),
      update: () => ({ [WORK_THREAD_KEY]: { ...busy, status: 'done' } }),
    });
    await workThreads.drain(resourceId);
    await waitFor(async () => (await queued())?.status === 'done');
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('is done')));
  });

  it('holds a queued thread while the host says it may not start, then starts it', async () => {
    const resourceId = unique('u-work-maystart');
    const { mainThreadId, threads, mainTexts, controller, storage, memory } =
      await setup(resourceId);
    const now = new Date();
    const busyId = unique('w-busy');
    const busy = { parentThreadId: mainThreadId, title: 'Busy', status: 'working' };
    await memory.saveThread({
      thread: {
        id: busyId,
        resourceId,
        title: 'Busy',
        createdAt: now,
        updatedAt: now,
        metadata: { [WORK_THREAD_KEY]: busy },
      },
    });
    let refusal: string | null = 'Your trial has ended.';
    const asked: string[] = [];
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      maxWorking: 1,
      mayStart: async (id) => {
        asked.push(id);
        return refusal;
      },
      mayStartRetryMs: 60_000,
    });
    const started = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
    });
    const queued = async () =>
      workThreadOf((await threads()).find((t) => t.id === started.threadId));
    await memory.updateThreadMetadata({
      id: busyId,
      update: () => ({ [WORK_THREAD_KEY]: { ...busy, status: 'done' } }),
    });

    // A slot is free, but the host refuses: it stays queued, saying why.
    await workThreads.drain(resourceId);
    expect(asked).toEqual([resourceId]);
    expect(await queued()).toMatchObject({ status: 'queued', latest: 'Your trial has ended.' });
    expect(await controller.getSession(workSessionId(resourceId, started.threadId))).toBe(
      undefined,
    );

    refusal = null;
    await workThreads.drain(resourceId);
    await waitFor(async () => (await queued())?.status === 'done');
    await waitFor(async () => (await mainTexts()).some((t) => t.includes('is done')));
  });

  it("lets the main chat list, read and message the threads it started, and no other's", async () => {
    const resourceId = unique('u-work-steer');
    const { mainThreadId, threads, mainTexts, controller, storage, memory } =
      await setup(resourceId);
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
    });
    const { threadId } = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
    });
    await waitFor(async () => workThreadOf((await threads())[0])?.status === 'done');
    const tools = workThreads.steering;
    const ctx = { agent: { threadId: mainThreadId, resourceId } };
    // Called as the controller calls them: the input, then the run's context.
    // biome-ignore lint/suspicious/noExplicitAny: each tool's result is read loosely here
    type Execute = (input: unknown, c: unknown) => Promise<Record<string, any>>;
    const call = (id: keyof typeof tools, input: unknown, c: unknown = ctx) =>
      (tools[id].execute as unknown as Execute)(input, c);

    const { threads: listed } = await call(LIST_THREADS_TOOL, {});
    expect(listed).toEqual([
      expect.objectContaining({ threadId, title: 'Spring newsletter plan', status: 'done' }),
    ]);
    // The run's own messages go to the Memory's store, which this test keeps apart; the
    // thread's words are read from the controller's store, as the thread routes read them.
    await memory.saveMessages({
      messages: [
        {
          id: runId('w-reply'),
          role: 'assistant',
          threadId,
          resourceId,
          createdAt: new Date(),
          content: {
            format: 2,
            parts: [{ type: 'text', text: 'Subject: Spring is here.' }],
            content: 'Subject: Spring is here.',
          },
        },
      ],
    });
    const read = await call(READ_THREAD_TOOL, { threadId });
    expect(read.messages.at(-1)).toEqual({
      from: 'thread',
      text: expect.stringContaining('Subject: Spring is here.'),
    });

    const sent = await call(MESSAGE_THREAD_TOOL, {
      threadId,
      message: 'Add a section on spring recipes.',
    });
    expect(sent.delivered).toBe('now');
    await waitFor(async () =>
      (await mainTexts()).some((t) => t.includes('Added a fourth section: spring recipes.')),
    );

    // Another chat of the same user can't reach it; inside the thread, it lists only others.
    await expect(
      call(READ_THREAD_TOOL, { threadId }, { agent: { threadId: 'other-chat', resourceId } }),
    ).rejects.toThrow(/no thread with that id/);
    expect(await call(LIST_THREADS_TOOL, {}, { agent: { threadId, resourceId } })).toEqual({
      threads: [],
    });
    await expect(
      call(READ_THREAD_TOOL, { threadId }, { agent: { threadId, resourceId } }),
    ).rejects.toThrow(/That is this thread/);

    // Suggesting starts nothing: it names what it offered, and only the main chat offers.
    const offer = { threads: [{ title: 'Summer plan', why: 'Next season.', brief: 'Plan it.' }] };
    expect(await call(SUGGEST_THREADS_TOOL, offer)).toEqual({ suggested: ['Summer plan'] });
    expect(await threads()).toHaveLength(1);
    await expect(
      call(SUGGEST_THREADS_TOOL, offer, { agent: { threadId, resourceId } }),
    ).rejects.toThrow(/Only the main chat/);
  });

  it('lets one thread list, read and message another, signed, and stops a long chain', async () => {
    const resourceId = unique('u-work-siblings');
    const { mainThreadId, threads, mainTexts, controller, storage } = await setup(resourceId);
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
    });
    const status = async (id: string) =>
      workThreadOf((await threads()).find((t) => t.id === id))?.status;
    const plan = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
    });
    await waitFor(async () => (await status(plan.threadId)) === 'done');
    const recipes = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring recipes',
      brief: 'Collect three spring recipes.',
    });
    await waitFor(async () => (await status(recipes.threadId)) === 'done');

    const tools = workThreads.steering;
    // biome-ignore lint/suspicious/noExplicitAny: each tool's result is read loosely here
    type Execute = (input: unknown, c: unknown) => Promise<Record<string, any>>;
    const fromPlan = { agent: { threadId: plan.threadId, resourceId } };
    const call = (id: keyof typeof tools, input: unknown, c: unknown = fromPlan) =>
      (tools[id].execute as unknown as Execute)(input, c);

    // From inside a thread: its siblings, never itself.
    const { threads: listed } = await call(LIST_THREADS_TOOL, {});
    expect(listed).toEqual([
      expect.objectContaining({ threadId: recipes.threadId, title: 'Spring recipes' }),
    ]);
    const read = await call(READ_THREAD_TOOL, { threadId: recipes.threadId });
    expect(read.title).toBe('Spring recipes');

    // The message is signed with the sending thread, and the reply reports to the main chat.
    const sent = await call(MESSAGE_THREAD_TOOL, {
      threadId: recipes.threadId,
      message: 'Send me the recipe titles.',
    });
    expect(sent.delivered).toBe('now');
    await waitFor(async () =>
      (await mainTexts()).some((t) => t.includes('Sent the titles: pea soup')),
    );

    // A thread can't message itself, and a chain at the limit can't grow.
    await expect(
      call(MESSAGE_THREAD_TOOL, { threadId: plan.threadId, message: 'Hi.' }),
    ).rejects.toThrow(/That is this thread/);
    const { RequestContext } = await import('@mastra/core/request-context');
    const deep = new RequestContext();
    deep.set(THREAD_HOPS_KEY, MAX_THREAD_HOPS);
    await expect(
      call(
        MESSAGE_THREAD_TOOL,
        { threadId: recipes.threadId, message: 'Again.' },
        { ...fromPlan, requestContext: deep },
      ),
    ).rejects.toThrow(/the most this project allows/);
    // Only the main chat suggests threads.
    const offer = { threads: [{ title: 'Summer plan', why: 'Next season.', brief: 'Plan it.' }] };
    await expect(call(SUGGEST_THREADS_TOOL, offer)).rejects.toThrow(/Only the main chat/);
  });

  it('refuses suggestions from a run that read untrusted content, with the host mark', async () => {
    const resourceId = unique('u-work-suggest-untrusted');
    const { mainThreadId, controller, storage } = await setup(resourceId);
    const { RequestContext } = await import('@mastra/core/request-context');
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      startsUntrusted: (rc) => (rc as InstanceType<typeof RequestContext>)?.get('tainted') === true,
      refusedSuggestion: { dropArgs: 'host-mark' },
    });
    const tainted = new RequestContext();
    tainted.set('tainted', true);
    // biome-ignore lint/suspicious/noExplicitAny: the tool's result is read loosely here
    type Execute = (input: unknown, c: unknown) => Promise<Record<string, any>>;
    const suggest = workThreads.steering[SUGGEST_THREADS_TOOL].execute as unknown as Execute;
    const offer = { threads: [{ title: 'Summer plan', why: 'Next season.', brief: 'Plan it.' }] };
    const agent = { threadId: mainThreadId, resourceId };
    // Refused as a result carrying the host's fields, for its memory to act on.
    expect(await suggest(offer, { agent, requestContext: tainted })).toEqual({
      refused: expect.stringMatching(/read outside content/),
      dropArgs: 'host-mark',
    });
    expect(await suggest(offer, { agent, requestContext: new RequestContext() })).toEqual({
      suggested: ['Summer plan'],
    });
  });

  it("runs a message sent mid-run as a run of its own, with the host's context, and reports both", async () => {
    const resourceId = unique('u-work-mid-run');
    const { mainThreadId, controller, storage, memory } = await setup(resourceId);
    const contexts: Array<{ untrusted: boolean; marked: unknown }> = [];
    const workThreads = createWorkThreads({
      getController: async () => controller,
      storage,
      agent: chatAgent,
      runContext: (context, thread) => {
        context.set('host.untrusted', thread.untrusted === true);
        contexts.push({ untrusted: thread.untrusted === true, marked: context.get('caller') });
      },
      // Words only from runs that never said "spring recipes" (a stand-in for untrusted text).
      reportsWords: ({ runMessages }) => !JSON.stringify(runMessages).includes('spring recipes'),
    });
    const caller = new (await import('@mastra/core/request-context')).RequestContext();
    caller.set('caller', 'main');
    const { threadId } = await workThreads.start({
      resourceId,
      parentThreadId: mainThreadId,
      title: 'Spring newsletter plan',
      brief: 'Plan the spring newsletter: three sections and a subject line.',
      requestContext: caller,
    });
    const sent = await workThreads.message({
      threadId,
      resourceId,
      text: 'From the main chat: Add a section on spring recipes.',
      requestContext: caller,
    });
    expect(sent.running).toBe(true);

    const reports = async () =>
      (await memory.listMessages({ threadId: mainThreadId })).messages.filter(isReport);
    await waitFor(async () => (await reports()).length === 2);
    const texts = (await reports()).map(textOf);
    expect(texts[0]).toContain('Subject: Spring is here.');
    // Each report is judged by its own run: the second carries no words.
    expect(texts[1]).toMatch(/is done\.$/);
    expect(texts[1]).not.toContain('Added a fourth section');
    expect(contexts).toEqual([
      { untrusted: false, marked: 'main' },
      { untrusted: false, marked: 'main' },
    ]);
  });
});
