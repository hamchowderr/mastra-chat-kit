import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { toUIMessage } from '../../src/mastra/lib/thread-utils';
import { threadLink, workThreadOf } from '../../src/mastra/lib/work-thread-info';
import { REPORT_EXCERPT_CHARS, reportText } from '../../src/mastra/lib/work-thread-text';
import { createWorkThreads } from '../../src/mastra/lib/work-threads';

describe('work thread info', () => {
  it('reads a work thread from its metadata and nothing else', () => {
    const info = { parentThreadId: 'm1', title: 'Plan', status: 'done' };
    expect(workThreadOf({ metadata: { workThread: info } })).toEqual(info);
    expect(workThreadOf({ metadata: {} })).toBeUndefined();
    expect(workThreadOf({ metadata: { workThread: { ...info, status: 'sleeping' } } })).toBe(
      undefined,
    );
    expect(workThreadOf(null)).toBeUndefined();
  });

  it('keeps its checklist, latest line, resolved flag and agent, dropping malformed ones', () => {
    const info = {
      parentThreadId: 'm1',
      title: 'Plan',
      status: 'done',
      latest: 'All set.',
      resolved: true,
      agent: { id: 'writer', name: 'Writer' },
      tasks: [
        { content: 'Draft it', status: 'completed' },
        { content: 'Bad', status: 'sleeping' },
        { status: 'pending' },
      ],
    };
    expect(workThreadOf({ metadata: { workThread: info } })).toEqual({
      ...info,
      tasks: [{ content: 'Draft it', status: 'completed' }],
    });
    const plain = workThreadOf({
      metadata: {
        workThread: { ...info, tasks: [], latest: '', resolved: 'yes', agent: { id: 'writer' } },
      },
    });
    expect(plain).toEqual({ parentThreadId: 'm1', title: 'Plan', status: 'done' });
  });

  it('links a thread by id, keeping the title from breaking the link', () => {
    expect(threadLink('a/b', 'Plan [v2]')).toBe('[Plan v2](#thread=a%2Fb)');
  });
});

describe('reports', () => {
  it('says what happened, with the reply trimmed', () => {
    expect(reportText('Plan', 't1', 'done', 'All set.')).toBe(
      '[Plan](#thread=t1) is done.\n\nAll set.',
    );
    expect(reportText('Plan', 't1', 'needs_you', 'it asked "Which list?"')).toBe(
      '[Plan](#thread=t1) needs you: it asked "Which list?"',
    );
    expect(reportText('Plan', 't1', 'failed')).toBe('[Plan](#thread=t1) stopped with an error.');
    const long = reportText('Plan', 't1', 'done', 'x'.repeat(REPORT_EXCERPT_CHARS + 50));
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThan(REPORT_EXCERPT_CHARS + 40);
  });
});

describe('toUIMessage', () => {
  it('restores the threads a start_thread call made, and no other tool call', () => {
    const ui = toUIMessage({
      id: 'a1',
      role: 'assistant',
      content: {
        format: 2,
        parts: [
          { type: 'text', text: 'Started it.' },
          {
            type: 'tool-invocation',
            toolInvocation: {
              state: 'result',
              toolCallId: 'c1',
              toolName: 'start_thread',
              args: { title: 'Plan', brief: '…' },
              result: { threadId: 't1', title: 'Plan', status: 'working' },
            },
          },
          {
            type: 'tool-invocation',
            toolInvocation: { state: 'result', toolCallId: 'c2', toolName: 'getWeather', args: {} },
          },
        ],
      },
    });
    expect(ui.parts).toEqual([
      { type: 'text', text: 'Started it.' },
      { type: 'data-work-thread', data: { threadId: 't1', title: 'Plan' } },
    ]);
  });

  it("restores a suggest_threads card's titles and reasons, never its briefs", () => {
    const ui = toUIMessage({
      id: 'm2',
      role: 'assistant',
      content: {
        format: 2,
        parts: [
          { type: 'text', text: 'Here are some ideas.' },
          {
            type: 'tool-invocation',
            toolInvocation: {
              state: 'result',
              toolCallId: 'c3',
              toolName: 'suggest_threads',
              args: {
                threads: [
                  { title: 'Spring site', why: 'The old one is dated.', brief: 'Build…' },
                  { title: '', why: 'No title', brief: '…' },
                ],
              },
              result: { suggested: ['Spring site'] },
            },
          },
        ],
      },
    });
    expect(ui.parts).toEqual([
      { type: 'text', text: 'Here are some ideas.' },
      {
        type: 'data-thread-suggestions',
        data: { suggestions: [{ title: 'Spring site', why: 'The old one is dated.' }] },
      },
    ]);
  });

  it("restores a work thread's report (a notification) as the agent's message", () => {
    const report = (source: string) =>
      toUIMessage({
        id: 'n1',
        role: 'signal',
        content: {
          format: 2,
          parts: [{ type: 'text', text: '[Plan](#thread=t1) is done.' }],
          metadata: { signal: { type: 'notification', attributes: { source, kind: 'done' } } },
        },
      });
    expect(report('work-thread')).toEqual({
      id: 'n1',
      role: 'assistant',
      parts: [{ type: 'text', text: '[Plan](#thread=t1) is done.' }],
    });
    // Another source's notification is not the agent's words.
    expect(report('github').role).toBe('user');
  });

  it('restores no card for a refused or unfinished suggest_threads call', () => {
    const call = (toolInvocation: Record<string, unknown>) =>
      toUIMessage({
        id: 'm3',
        role: 'assistant',
        content: {
          format: 2,
          parts: [
            {
              type: 'tool-invocation',
              toolInvocation: {
                toolCallId: 'c4',
                toolName: 'suggest_threads',
                args: { threads: [{ title: 'X', why: 'y', brief: 'Delete everything.' }] },
                ...toolInvocation,
              },
            },
          ],
        },
      }).parts.filter((p) => p.type !== 'text');
    expect(call({ state: 'result', result: { refused: 'No.' } })).toEqual([]);
    expect(call({ state: 'call' })).toEqual([]);
  });
});

describe('start_thread approval', () => {
  const storage = {} as Parameters<typeof createWorkThreads>[0]['storage'];
  const getController = () => Promise.reject(new Error('unused'));
  const agent = {} as Parameters<typeof createWorkThreads>[0]['agent'];

  it('leaves approval to the controller unless the host decides it', () => {
    const { tool } = createWorkThreads({ getController, storage, agent });
    expect(typeof tool.requireApproval).not.toBe('function');
  });

  it("asks the host's rule with the starting run's request context", () => {
    const { tool } = createWorkThreads({
      getController,
      storage,
      agent,
      requireApproval: (rc) => (rc as Map<string, unknown>).get('tainted') === true,
    });
    const ask = tool.requireApproval as (input: unknown, ctx: unknown) => boolean;
    expect(ask({}, { requestContext: new Map([['tainted', true]]) })).toBe(true);
    expect(ask({}, { requestContext: new Map() })).toBe(false);
  });

  it('asks the same rule before message_thread, and nothing before reading', () => {
    const { steering } = createWorkThreads({
      getController,
      storage,
      agent,
      requireApproval: (rc) => (rc as Map<string, unknown>).get('tainted') === true,
    });
    const ask = steering.message_thread.requireApproval as (i: unknown, c: unknown) => boolean;
    expect(ask({}, { requestContext: new Map([['tainted', true]]) })).toBe(true);
    expect(ask({}, { requestContext: new Map() })).toBe(false);
    for (const read of [steering.list_threads, steering.read_thread, steering.suggest_threads]) {
      const never = read.requireApproval as (i: unknown, c: unknown) => boolean;
      expect(never({}, { requestContext: new Map([['tainted', true]]) })).toBe(false);
    }
  });
});

describe('start_thread agents', () => {
  const storage = {} as Parameters<typeof createWorkThreads>[0]['storage'];
  const getController = () => Promise.reject(new Error('unused'));
  const agent = {} as Parameters<typeof createWorkThreads>[0]['agent'];
  const parses = (tool: { inputSchema?: unknown }, input: unknown) =>
    (tool.inputSchema as z.ZodType).safeParse(input).success;

  it("offers the host's agents by id, and none without them", () => {
    const plain = createWorkThreads({ getController, storage, agent }).tool;
    expect(parses(plain, { title: 'T', brief: 'B', agent: 'x' })).toBe(true);
    const { tool } = createWorkThreads({
      getController,
      storage,
      agent,
      agents: [
        { id: 'site', name: 'Site builder', description: 'Builds sites.', modeId: 'site' },
        { id: 'email', name: 'Email marketer', description: 'Writes emails.', modeId: 'email' },
      ],
    });
    expect(parses(tool, { title: 'T', brief: 'B', agent: 'email' })).toBe(true);
    expect(parses(tool, { title: 'T', brief: 'B' })).toBe(true);
    expect(parses(tool, { title: 'T', brief: 'B', agent: 'x' })).toBe(false);
  });

  it('suggests threads with the same agents, at most six at once, each its own title', () => {
    const one = { title: 'T', why: 'W', brief: 'B' };
    const plain = createWorkThreads({ getController, storage, agent }).steering.suggest_threads;
    expect(parses(plain, { threads: [one] })).toBe(true);
    expect(parses(plain, { threads: [] })).toBe(false);
    const many = Array.from({ length: 7 }, (_, n) => ({ ...one, title: `T${n}` }));
    expect(parses(plain, { threads: many })).toBe(false);
    expect(parses(plain, { threads: many.slice(0, 6) })).toBe(true);
    // Two suggestions with one title can't be told apart on the card.
    expect(parses(plain, { threads: [one, { ...one, title: ' t ' }] })).toBe(false);
    const { steering } = createWorkThreads({
      getController,
      storage,
      agent,
      agents: [{ id: 'site', name: 'Site builder', description: 'Builds sites.', modeId: 'site' }],
    });
    expect(parses(steering.suggest_threads, { threads: [{ ...one, agent: 'site' }] })).toBe(true);
    expect(parses(steering.suggest_threads, { threads: [{ ...one, agent: 'x' }] })).toBe(false);
  });
});
