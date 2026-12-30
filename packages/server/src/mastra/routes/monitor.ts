// ──────────────────────────────────────────────────────────────────────────
// The agent monitor's live feed (bead mastra-chat-kit-0z6.2).
//
// GET /agent-controller/monitor is a Server-Sent Events stream for the signed-in user:
// first a `snapshot` of every thread's status record (lib/agent-status.ts), then one
// `status` event per change, and a regular `heartbeat` event (event-stream.ts).
// It only reads: closing the page ends the stream and nothing else, so no run is aborted.
// Acting on a run (approve, decline, stop) goes through Mastra's built-in session routes.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import { toEntityType } from '@mastra/core/storage';
import type { AgentStatusRecord } from '../lib/agent-status';
import { DEFAULT_HEARTBEAT_MS, eventStream } from './event-stream';
import { resourceIdOf } from './resource';
import type { ChatServerDeps } from './types';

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
        const heartbeatMs = monitor.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
        return eventStream(c.req.raw.signal, heartbeatMs, ({ send }) => {
          send('snapshot', {
            records: tracker.list(resourceId),
            heartbeatMs,
            system: monitor.commandSystem,
          });
          return tracker.onChange((record: AgentStatusRecord) => {
            // Another user's thread never reaches this stream.
            if (record.resourceId === resourceId) send('status', record);
          });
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
