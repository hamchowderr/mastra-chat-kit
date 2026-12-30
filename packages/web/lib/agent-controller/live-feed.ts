// One live feed from the server (its routes/event-stream.ts): a snapshot, then changes, then
// a regular heartbeat. A dead connection often raises no error, it only goes silent: after
// missed heartbeats nothing is certain, so this says so and opens a new connection, which
// starts with a fresh snapshot. The agent monitor and the knowledge map both read through it.

/** The server's heartbeat interval until a snapshot states it. */
const DEFAULT_HEARTBEAT_MS = 15_000;
/** Silence for this many heartbeats means the feed is lost. */
const MISSED_HEARTBEATS = 2.5;

export type LiveFeedOptions = {
  url: string;
  /** Called with each event's data, by event name; `snapshot` starts every connection. */
  on: { snapshot: (data: never) => void } & Record<string, (data: never) => void>;
  /** True after a snapshot, false once the feed is lost. */
  onConnected: (connected: boolean) => void;
};

/** Opens the feed and keeps it open. Returns what closes it. */
export function openLiveFeed({ url, on, onConnected }: LiveFeedOptions): () => void {
  if (typeof EventSource === 'undefined') return () => {};
  let source: EventSource;
  let silence: ReturnType<typeof setTimeout>;
  let limit = DEFAULT_HEARTBEAT_MS * MISSED_HEARTBEATS;
  const heard = () => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      onConnected(false);
      source.close();
      open();
    }, limit);
  };
  const open = () => {
    const current = new EventSource(url);
    source = current;
    heard();
    current.addEventListener('heartbeat', heard);
    for (const [name, handle] of Object.entries(on)) {
      current.addEventListener(name, (e) => {
        const data = JSON.parse((e as MessageEvent).data);
        if (name === 'snapshot' && data.heartbeatMs) limit = data.heartbeatMs * MISSED_HEARTBEATS;
        heard();
        handle(data as never);
        if (name === 'snapshot') onConnected(true);
      });
    }
    // EventSource reconnects by itself; until a new snapshot comes, nothing is certain.
    current.onerror = () => onConnected(false);
  };
  open();
  return () => {
    clearTimeout(silence);
    source.close();
  };
}
