// Same-origin proxy for Mastra's built-in AgentController routes
// (@mastra/server, /api/agent-controller/:controllerId/...), which the browser drives
// through @mastra/client-js (`new MastraClient({ apiPrefix: '/api/mastra' })`).
//
// The browser never learns its user id. It addresses its Session as `me`, and a work
// thread's as `me::work:<threadId>`; this proxy swaps `me` for the signed-in user (the
// JWT `sub` the server maps to the resource id) in the path and in `POST /sessions`.
// The server checks every route again (packages/server routes/controller-guard.ts).
import { requestUser, SERVER_URL, userHeaders } from '@/lib/mastra-proxy';

/** The controller the kit registers (`agentControllers: { chat }`). */
export const CONTROLLER_ID = 'chat';

/** What the browser calls its own Session. */
export const SELF = 'me';

const WORK = '::work:';

/** `me` → user, `me::work:<id>` → `<user>::work:<id>`; anything else is not ours. */
function sessionFor(segment: string, user: string): string | null {
  if (segment === SELF) return user;
  if (segment.startsWith(`${SELF}${WORK}`)) return `${user}${segment.slice(SELF.length)}`;
  return null;
}

/**
 * The upstream path for `segments` (what follows /api/mastra/), or null when the
 * browser may not reach it: only /agent-controller/chat/... is forwarded.
 */
export function upstreamPath(segments: string[], user: string): string | null {
  const [root, controller, kind, session, ...rest] = segments;
  if (root !== 'agent-controller' || controller !== CONTROLLER_ID) return null;
  if (kind === 'sessions' && session !== undefined) {
    const id = sessionFor(decodeURIComponent(session), user);
    if (id === null) return null;
    return ['', 'api', root, controller, kind, encodeURIComponent(id), ...rest].join('/');
  }
  return ['', 'api', ...segments.filter((s) => s !== undefined)].join('/');
}

/** Forward one browser request to the Mastra server and stream the answer back. */
export async function forwardController(request: Request, segments: string[]): Promise<Response> {
  const user = await requestUser(request);
  if (user instanceof Response) return user;
  const path = upstreamPath(segments, user);
  if (path === null) return Response.json({ error: 'Not found' }, { status: 404 });

  const headers = userHeaders(user);
  const type = request.headers.get('content-type');
  if (type) headers.set('content-type', type);
  headers.set('accept', request.headers.get('accept') ?? '*/*');

  let body: string | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    body = await request.text();
    // Creating the Session: the browser names it `me`.
    if (segments.length === 3 && segments[2] === 'sessions' && body) {
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        if (parsed.sessionId === SELF) parsed.sessionId = user;
        if (parsed.resourceId === SELF) parsed.resourceId = user;
        body = JSON.stringify(parsed);
      } catch {
        return Response.json({ error: 'Invalid JSON' }, { status: 400 });
      }
    }
  }

  const url = new URL(request.url);
  const upstream = await fetch(`${SERVER_URL}${path}${url.search}`, {
    method: request.method,
    headers,
    body,
    cache: 'no-store',
    // A closed tab ends the upstream request too (the SSE stream above all).
    signal: request.signal,
  });
  const out = new Headers({ 'cache-control': 'no-store' });
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) out.set('content-type', upstreamType);
  if (upstreamType?.includes('text/event-stream'))
    out.set('cache-control', 'no-cache, no-transform');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
