/**
 * A Server-Sent Events response for a live feed (the agent monitor, the knowledge map): it
 * sends a regular `heartbeat` event and closes with the page. The heartbeat is an event, not
 * a comment, because a page can't see comments: it is how the page knows the feed is alive.
 */

export const DEFAULT_HEARTBEAT_MS = 15_000;

export type EventStream = {
  send: (event: string, data: unknown) => void;
  /** Ends the feed; the page's EventSource connects again by itself. */
  close: () => void;
};

/** `start` sends the first event and subscribes; what it returns runs once, when the feed ends. */
export function eventStream(
  signal: AbortSignal | undefined,
  heartbeatMs: number,
  start: (stream: EventStream) => () => void,
): Response {
  const encoder = new TextEncoder();
  let cleanup: () => void = () => {};

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      let stop: () => void = () => {};
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          close();
        }
      };
      const heartbeat = setInterval(() => send('heartbeat', {}), heartbeatMs);

      function close() {
        if (!open) return;
        open = false;
        clearInterval(heartbeat);
        stop();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
      cleanup = close;
      const started = start({ send, close });
      // Closed while starting: nothing else will run its cleanup.
      if (open) stop = started;
      else started();
      signal?.addEventListener('abort', close);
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
}
