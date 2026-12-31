// Same-origin proxy for Mastra's built-in AgentController routes
// (@mastra/server, /api/agent-controller/:controllerId/...), which the browser drives
// through @mastra/client-js (`new MastraClient({ apiPrefix: '/api/mastra' })`), and for
// the agent routes (/api/agents/:agentId/...) of the agents the host lists
// (`configureChatKitProxy({ agents })`).
//
// The browser never learns its user id. It addresses its Session as `me`, and a work
// thread's as `me::work:<threadId>`; this proxy swaps `me` for the signed-in user (the
// JWT `sub` the server maps to the resource id) in the path and in `POST /sessions`.
// An agent route names the user in `resourceId`: the browser sends `me` there too.
// The server checks every route again (packages/server routes/controller-guard.ts and
// agent-guard.ts).
import { proxyConfig, requestUser, SERVER_URL, userHeaders } from '@/lib/mastra-proxy';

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

/** Tells the server this came from a browser, so it checks it even without auth. */
export const PROXY_HEADER = 'x-chat-kit-proxy';

/**
 * The upstream path for `segments` (what follows /api/mastra/, decoded by Next), or null
 * when the browser may not reach it: only /agent-controller/chat/... and the listed
 * agents' /agents/<id>/... are forwarded.
 *
 * Each segment is encoded again. A decoded one can hold `../`, which would otherwise walk
 * out of the allowed path to any route on the server, past its guards.
 */
export function upstreamPath(segments: string[], user: string): string | null {
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  const [root, owner, kind, session, ...rest] = segments;
  const allowed =
    root === 'agent-controller'
      ? owner === CONTROLLER_ID
      : root === 'agents' && kind !== undefined && (proxyConfig().agents ?? []).includes(owner);
  if (!allowed) return null;
  let path = segments;
  if (root === 'agent-controller' && kind === 'sessions' && session !== undefined) {
    const id = sessionFor(decodeURIComponent(session), user);
    if (id === null) return null;
    path = [root, owner, kind, id, ...rest];
  }
  return ['/api', ...path.map(encodeURIComponent)].join('/');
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
  headers.set(PROXY_HEADER, '1');

  let body: string | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    body = await request.text();
    // Creating the Session, or an agent route: the browser names the user `me`.
    const namesUser =
      segments[0] === 'agents' || (segments.length === 3 && segments[2] === 'sessions');
    if (namesUser && body) {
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
  if (url.searchParams.get('resourceId') === SELF) url.searchParams.set('resourceId', user);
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
