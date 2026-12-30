// ──────────────────────────────────────────────────────────────────────────
// The agent monitor's live feed (bead mastra-chat-kit-0z6.2).
//
// GET /agent-controller/monitor is a Server-Sent Events stream for the signed-in user:
// first a `snapshot` of every thread's status record (lib/agent-status.ts), then one
// `status` event per change, and a regular `heartbeat` event. The heartbeat is an event, not
// a comment, because a page can't see comments: it is how the page knows the feed is alive.
// It only reads: closing the page ends the stream and nothing else, so no run is aborted.
// Acting on a run (approve, decline, stop) goes through Mastra's built-in session routes.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import { toEntityType } from '@mastra/core/storage';
import type { AgentStatusRecord } from '../lib/agent-status';
import { resourceIdOf } from './resource';
import type { ChatServerDeps } from './types';

const DEFAULT_HEARTBEAT_MS = 15_000;

/** Mastra's token metrics; TokenCostControl sums the same two for its cost (core 1.91). */
const TOKEN_METRICS = ['mastra_model_total_input_tokens', 'mastra_model_total_output_tokens'];

/** What one thread has used so far. */
export type ThreadCost = { tokens: number; cost?: number; unit?: string };

export const createMonitorRoutes = (deps: ChatServerDeps) => {
  const monitor = deps.monitor;
  if (!monitor) return [];
  return [
    registerApiRoute('/agent-controller/monitor', {
      method: 'GET',
      // biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
      handler: async (c: any) => {
        const tracker = await monitor.getTracker();
        if (!tracker) return c.json({ error: 'The agent monitor is off.' }, 404);
        const resourceId = resourceIdOf(c) ?? monitor.defaultResourceId;
        const encoder = new TextEncoder();
        let cleanup: () => void = () => {};

        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            let open = true;
            const write = (text: string) => {
              if (!open) return;
              try {
                controller.enqueue(encoder.encode(text));
              } catch {
                close();
              }
            };
            const send = (event: string, data: unknown) =>
              write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

            const heartbeatMs = monitor.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
            send('snapshot', {
              records: tracker.list(resourceId),
              heartbeatMs,
              system: monitor.commandSystem,
            });
            const stopChanges = tracker.onChange((record: AgentStatusRecord) => {
              // Another user's thread never reaches this stream.
              if (record.resourceId === resourceId) send('status', record);
            });
            const heartbeat = setInterval(() => send('heartbeat', {}), heartbeatMs);

            function close() {
              if (!open) return;
              open = false;
              clearInterval(heartbeat);
              stopChanges();
              try {
                controller.close();
              } catch {
                /* already closed */
              }
            }
            cleanup = close;
            c.req.raw.signal?.addEventListener('abort', close);
          },
          cancel() {
            cleanup();
          },
        });

        return new Response(body, {
          headers: {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
          },
        });
      },
    }),
    // What each of the user's threads has used so far, for the monitor's rows: Mastra's
    // token metrics grouped by thread, with the estimated cost Mastra prices them at (the
    // same metrics TokenCostControl reads). Empty when observability storage is off.
    registerApiRoute('/agent-controller/monitor/costs', {
      method: 'GET',
      // biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
      handler: async (c: any) => {
        const resourceId = resourceIdOf(c) ?? monitor.defaultResourceId;
        const store = await c.get('mastra')?.getStorage()?.getStore('observability');
        if (!store?.getMetricBreakdown) return c.json({ costs: {} });
        try {
          const { groups } = await store.getMetricBreakdown({
            name: TOKEN_METRICS,
            groupBy: ['threadId'],
            aggregation: 'sum',
            filters: { resourceId, entityType: toEntityType('agent') ?? undefined },
          });
          const costs: Record<string, ThreadCost> = {};
          for (const g of groups) {
            const threadId = g.dimensions.threadId;
            if (!threadId) continue;
            costs[threadId] = {
              tokens: g.value,
              ...(typeof g.estimatedCost === 'number' ? { cost: g.estimatedCost } : {}),
              ...(g.costUnit ? { unit: g.costUnit } : {}),
            };
          }
          return c.json({ costs });
        } catch {
          // A store that can't group by thread: no costs rather than a broken monitor.
          return c.json({ costs: {} });
        }
      },
    }),
  ];
};
