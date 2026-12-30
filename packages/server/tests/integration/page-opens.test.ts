import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import type { AgentController } from '@mastra/core/agent-controller';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO_ALLOWED_TOOLS,
  createChatAgentController,
  getWorkThreads,
} from '../../src/mastra/lib/agent-controller';
import {
  chatKnowledge,
  copyChatKnowledge,
  KNOWLEDGE_SCOPE,
} from '../../src/mastra/lib/chat-knowledge';
import { getSharedStore } from '../../src/mastra/lib/memory';
import { createPageOpens, type PageOpen, type PageOpens } from '../../src/mastra/lib/page-opens';
import { specialistModeId } from '../../src/mastra/lib/specialist-modes';
import { workSessionId } from '../../src/mastra/lib/work-threads';

/**
 * Which agent opened which page, recorded from real runs (fixtures/chat.json, "PAGE
 * OPENS"): the main chat, the research helper and a work thread each call knowledge_read
 * on the synced Tool approvals page.
 */

const resourceId = `u-opens-${globalThis.crypto.randomUUID().slice(0, 8)}`;
let dir: string;
let opens: PageOpens;
let pageId: string;
let controller: AgentController;
let saved: PageOpen[] = [];
let fail = false;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'chat-kit-opens-'));
  await copyChatKnowledge();
  const storage = await chatKnowledge.getStorage();
  const [scope] = await storage.getScopesByAddress([KNOWLEDGE_SCOPE]);
  if (!scope) throw new Error('no org scope');
  const page = await storage.getPageByPath({
    scopeId: scope.id,
    path: ['guides', 'tool-approvals'],
    read: await chatKnowledge.readScopeFor([KNOWLEDGE_SCOPE]),
  });
  if (!page) throw new Error('no Tool approvals page');
  pageId = page.id;

  opens = createPageOpens(createClient({ url: `file:${dir}/opens.db` }));
  controller = createChatAgentController({
    storage: getSharedStore(),
    resourceId,
    browser: null,
    pageOpens: {
      ...opens,
      record: (open) => (fail ? Promise.reject(new Error('disk full')) : opens.record(open)),
    },
  });
  await controller.init();
}, 60_000);

beforeEach(async () => {
  fail = false;
  const before = await opens.list();
  saved = before;
});

afterAll(async () => {
  await controller?.destroy();
  await rm(dir, { recursive: true, force: true });
});

/** The opens saved since the test began. */
const added = async () => (await opens.list()).slice(0, (await opens.list()).length - saved.length);

/** One turn in a new conversation, approving what asks. Returns its events and thread. */
async function turn(content: string) {
  const session = await controller.createSession({ resourceId });
  for (const tool of AUTO_ALLOWED_TOOLS) session.grantTool(tool);
  await session.thread.create();
  // biome-ignore lint/suspicious/noExplicitAny: AgentControllerEvent union is wide
  const events: any[] = [];
  const unsubscribe = session.subscribe((event) => {
    events.push(event);
    if (event.type === 'tool_approval_required') {
      session.respondToToolApproval({ decision: 'approve', toolCallId: event.toolCallId });
    }
  });
  await session.sendMessage({ content });
  unsubscribe();
  return { events, threadId: session.thread.requireId() };
}

describe('page opens (AIMock)', () => {
  it('saves one open for a page the main chat searched for and read twice in a run', async () => {
    const start = Date.now();
    const { events, threadId } = await turn('Page opens: search, then read Tool approvals twice');
    const ended = events.filter((e) => e.type === 'tool_end');
    expect(ended).toHaveLength(3);
    expect(ended.some((e) => e.isError)).toBe(false);
    await vi.waitFor(async () => expect(await added()).toHaveLength(1));
    const [open] = await added();
    expect(open).toMatchObject({ pageId, agentId: 'chat', resourceId, threadId });
    expect(open?.at).toBeGreaterThanOrEqual(start);
    expect(open?.at).toBeLessThanOrEqual(Date.now());

    // The next run counts again.
    await turn('Page opens: search, then read Tool approvals twice');
    await vi.waitFor(async () => expect(await added()).toHaveLength(2));
  });

  it('saves nothing for a search alone, or a read that fails', async () => {
    const searched = await turn('Page opens: only search');
    expect(searched.events.find((e) => e.type === 'tool_end')?.isError).toBe(false);
    const missing = await turn('Page opens: read a missing page');
    const end = missing.events.find((e) => e.type === 'tool_end');
    expect(JSON.stringify(end?.result)).toContain('not found');
    expect(await added()).toEqual([]);
  });

  it('saves the research helper’s open under the helper, in the chat it worked for', async () => {
    const { events, threadId } = await turn('Page opens: have research read it');
    expect(events.find((e) => e.type === 'subagent_tool_end')?.subToolName).toBe('knowledge_read');
    await vi.waitFor(async () => expect(await added()).toHaveLength(1));
    expect((await added())[0]).toMatchObject({ pageId, agentId: 'research', threadId });
  });

  it('saves a work thread’s open under its agent and its own conversation', async () => {
    const { threadId: parentThreadId } = await turn('Page opens: only search');
    const started = await getWorkThreads(controller)?.start({
      resourceId,
      parentThreadId,
      title: 'Read the page',
      brief: 'Page opens: read it in a work thread',
      agent: {
        id: 'research',
        name: 'Research',
        description: '',
        modeId: specialistModeId('research'),
      },
    });
    // The read asks first in a thread too; approve it there.
    const session = await controller.getSession(workSessionId(resourceId, started?.threadId ?? ''));
    const approve = () => {
      for (const toolCallId of session?.displayState.get().pendingApprovals.keys() ?? []) {
        session?.respondToToolApproval({ decision: 'approve', toolCallId });
      }
    };
    await vi.waitFor(async () => {
      approve();
      expect(await added()).toHaveLength(1);
    }, 15_000);
    expect((await added())[0]).toMatchObject({
      pageId,
      agentId: 'research',
      resourceId,
      threadId: started?.threadId,
    });
  });

  it('still gives the agent the page when saving fails', async () => {
    fail = true;
    const { events } = await turn('Page opens: search, then read Tool approvals twice');
    const reads = events.filter((e) => e.type === 'tool_end').slice(1);
    expect(JSON.stringify(reads)).toContain('Tool approvals');
    expect(reads.some((e) => e.isError)).toBe(false);
    expect(events.find((e) => e.type === 'agent_end')?.reason).toBe('complete');
    expect(await added()).toEqual([]);
  });
});
