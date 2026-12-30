// ──────────────────────────────────────────────────────────────────────────
// The agent monitor's live feed (bead mastra-chat-kit-0z6.2).
//
// GET /agent-controller/monitor is a Server-Sent Events stream for the signed-in user:
// first a `snapshot` of every thread's status record (lib/agent-status.ts), then one
// `status` event per change, and a `heartbeat` comment so proxies keep it open. It
// only reads: closing the page ends the stream and nothing else, so no run is aborted.
// Acting on a run (approve, decline, stop) goes through Mastra's built-in session routes.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import type { AgentStatusRecord } from '../lib/agent-status';
import { resourceIdOf } from './resource';
import type { ChatServerDeps } from './types';

const DEFAULT_HEARTBEAT_MS = 15_000;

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
        let cleanup = () => undefined as void;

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

            send('snapshot', { records: tracker.list(resourceId) });
            const stopChanges = tracker.onChange((record: AgentStatusRecord) => {
              // Another user's thread never reaches this stream.
              if (record.resourceId === resourceId) send('status', record);
            });
            const heartbeat = setInterval(
              () => write(': heartbeat\n\n'),
              monitor.heartbeatMs ?? DEFAULT_HEARTBEAT_MS,
            );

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
  ];
};
