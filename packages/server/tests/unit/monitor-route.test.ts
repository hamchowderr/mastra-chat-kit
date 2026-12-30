import { describe, expect, it } from 'vitest';
import type { AgentStatusRecord } from '../../src/mastra/lib/agent-status';
import { createMonitorRoutes } from '../../src/mastra/routes/monitor';
import { ctx, deps, find } from '../helpers/route-harness';

/**
 * The agent monitor feed (GET /agent-controller/monitor): a snapshot of the caller's own
 * thread statuses, then their changes, and nothing of another user's. Closing the stream
 * only stops the feed.
 */

const rec = (resourceId: string, threadId: string, status: AgentStatusRecord['status']) =>
  ({
    resourceId,
    threadId,
    sessionId: 'me',
    status,
    since: 1,
    toolCount: 0,
    lastSignalAt: 1,
  }) satisfies AgentStatusRecord;

function fakeTracker(records: AgentStatusRecord[]) {
  const listeners = new Set<(r: AgentStatusRecord) => void>();
  return {
    listeners,
    tracker: {
      list: (resourceId: string) => records.filter((r) => r.resourceId === resourceId),
      onChange: (l: (r: AgentStatusRecord) => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
  };
}

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, count: number) {
  const decoder = new TextDecoder();
  let text = '';
  while ((text.match(/\n\n/g) ?? []).length < count) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  return text;
}

describe('/agent-controller/monitor', () => {
  it('is not registered without deps.monitor', () => {
    expect(createMonitorRoutes(deps())).toEqual([]);
  });

  it("streams the caller's snapshot and changes, never another user's", async () => {
    const { tracker, listeners } = fakeTracker([
      rec('alice', 't1', 'running'),
      rec('bob', 't2', 'failed'),
    ]);
    const route = find(
      createMonitorRoutes(
        deps({
          monitor: {
            getTracker: async () => tracker,
            defaultResourceId: 'shared',
            heartbeatMs: 60_000,
          },
        }),
      ),
      '/agent-controller/monitor',
      'GET',
    );
    const abort = new AbortController();
    const res = (await route.handler(
      ctx({ resourceId: 'alice', signal: abort.signal }).c,
    )) as Response;
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();

    const first = await readUntil(reader, 1);
    expect(first).toContain('event: snapshot');
    expect(first).toContain('"t1"');
    expect(first).not.toContain('"t2"');

    for (const l of listeners) {
      l(rec('bob', 't2', 'running'));
      l(rec('alice', 't1', 'success'));
    }
    const next = await readUntil(reader, 1);
    expect(next).toContain('event: status');
    expect(next).toContain('"success"');
    expect(next).not.toContain('bob');

    // Closing the page ends the feed and its listener; nothing else.
    abort.abort();
    expect((await reader.read()).done).toBe(true);
    expect(listeners.size).toBe(0);
  });

  it('sends its heartbeat as an event a page can read, and says how often', async () => {
    const { tracker } = fakeTracker([]);
    const route = find(
      createMonitorRoutes(
        deps({
          monitor: {
            getTracker: async () => tracker,
            defaultResourceId: 'shared',
            heartbeatMs: 5,
            commandSystem: 'linux',
          },
        }),
      ),
      '/agent-controller/monitor',
      'GET',
    );
    const abort = new AbortController();
    const res = (await route.handler(ctx({ signal: abort.signal }).c)) as Response;
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const text = await readUntil(reader, 2);
    expect(text).toContain('"heartbeatMs":5');
    expect(text).toContain('"system":"linux"');
    expect(text).toMatch(/event: heartbeat\ndata: /);
    abort.abort();
  });

  it('answers 404 when the tracker is off', async () => {
    const route = find(
      createMonitorRoutes(
        deps({ monitor: { getTracker: async () => undefined, defaultResourceId: 'shared' } }),
      ),
      '/agent-controller/monitor',
      'GET',
    );
    const call = ctx();
    await route.handler(call.c);
    expect(call.captured.status).toBe(404);
  });
});
