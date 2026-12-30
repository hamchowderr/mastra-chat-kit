import { describe, expect, it, vi } from 'vitest';
import { createControllerRoutes } from '../../src/mastra/routes/controller';
import { createThreadRoutes } from '../../src/mastra/routes/threads';
import { createWorkspaceRoutes } from '../../src/mastra/routes/workspace';
import { ctx, deps, find } from '../helpers/route-harness';

/**
 * The route modules are the portable half of this server — the HTTP contract the
 * web chat layer speaks — and nothing exercised them until this file. The suite
 * covered agents, tools and memory, so a refactor of the routes could typecheck,
 * build, and pass 31 tests while having changed behaviour.
 *
 * These are unit tests over the factories: build the routes with a fake deps
 * object and call handlers with a fake Hono context. No Mastra instance, no
 * network, no AIMock.
 */

describe('the route contract', () => {
  // The web layer fetches these exact paths. Adding or renaming one is a breaking
  // change for every installed consumer, so pin the whole surface.
  it('registers all 19 endpoints the kit serves itself', () => {
    const d = deps();
    const all = [
      ...createThreadRoutes(d),
      ...createControllerRoutes(d),
      ...createWorkspaceRoutes(d),
    ].map((r) => `${r.method} ${r.path}`);

    expect(all).toEqual(
      expect.arrayContaining([
        'GET /agent-controller/threads',
        'GET /agent-controller/threads/search',
        'GET /agent-controller/threads/:id/messages',
        'GET /agent-controller/threads/:id/pending',
        'POST /agent-controller/approval-info',
        'DELETE /agent-controller/threads/:id',
        'PATCH /agent-controller/threads/:id',
        'POST /agent-controller/stream',
        'POST /agent-controller/approve',
        'POST /agent-controller/answer',
        'POST /agent-controller/abort',
        'GET /agent-controller/goal',
        'DELETE /agent-controller/goal',
        'GET /agent-controller/om',
        'GET /agent-controller/schedules',
        'GET /images/:id',
        'GET /workspace/files',
        'GET /workspace/file',
        'GET /browser/screencast',
      ]),
    );
    expect(all).toHaveLength(19);
  });
});

describe('/agent-controller/threads/search — deps.search is optional', () => {
  // The whole point of making search optional: a consumer with no vector index
  // gets a working sidebar instead of a 500. Claimed when the seam was added;
  // this is what actually proves it.
  it('answers { threads: [] } when no search is wired, without touching the session', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createThreadRoutes(deps({ getSession })),
      '/agent-controller/threads/search',
      'GET',
    );
    const { c, captured } = ctx({ query: { q: 'anything' } });

    await route.handler(c);

    expect(captured.body).toEqual({ threads: [] });
    expect(captured.status).toBe(200);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('short-circuits a 1-character query without embedding it', async () => {
    const embed = vi.fn(() => Promise.resolve([0.1]));
    const query = vi.fn(() => Promise.resolve([]));
    const route = find(
      createThreadRoutes(deps({ search: { embed, query } })),
      '/agent-controller/threads/search',
      'GET',
    );
    const { c, captured } = ctx({ query: { q: 'a' } });

    await route.handler(c);

    expect(captured.body).toEqual({ threads: [] });
    expect(embed).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it('embeds the query and asks for 24 hits when search IS wired', async () => {
    const embed = vi.fn(() => Promise.resolve([0.1, 0.2]));
    const query = vi.fn(() => Promise.resolve([])); // no hits -> early return, no session needed
    const route = find(
      createThreadRoutes(deps({ search: { embed, query } })),
      '/agent-controller/threads/search',
      'GET',
    );
    const { c, captured } = ctx({ query: { q: 'hello world' } });

    await route.handler(c);

    expect(embed).toHaveBeenCalledWith('hello world');
    // No signed-in user on the request → the shared user (undefined resource id).
    expect(query).toHaveBeenCalledWith([0.1, 0.2], 24, undefined);
    expect(captured.body).toEqual({ threads: [] });
  });
});

describe('workspace routes read through deps, not the wiring', () => {
  it('/images/:id 404s on a miss and returns the bytes on a hit', async () => {
    const img = { base64: 'AAA', mediaType: 'image/png' };
    const routes = createWorkspaceRoutes(
      deps({ getImage: (id) => (id === 'known' ? img : undefined) }),
    );
    const route = find(routes, '/images/:id', 'GET');

    const miss = ctx({ param: { id: 'nope' } });
    await route.handler(miss.c);
    expect(miss.captured.status).toBe(404);

    const hit = ctx({ param: { id: 'known' } });
    await route.handler(hit.c);
    expect(hit.captured.body).toEqual(img);
    expect(hit.captured.status).toBe(200);
  });

  it('/workspace/files echoes the configured root and the tree from deps', async () => {
    const tree = [{ name: 'a.txt', path: 'a.txt', type: 'file' as const }];
    const routes = createWorkspaceRoutes(
      deps({
        workspace: {
          root: '/srv/ws',
          readTree: () => Promise.resolve(tree),
          readFile: () => Promise.resolve(null),
        },
      }),
    );
    const { c, captured } = ctx();

    await find(routes, '/workspace/files', 'GET').handler(c);

    expect(captured.body).toEqual({ root: '/srv/ws', tree });
  });

  it('/workspace/file requires ?path and 404s when the reader finds nothing', async () => {
    const routes = createWorkspaceRoutes(deps());
    const route = find(routes, '/workspace/file', 'GET');

    const noPath = ctx();
    await route.handler(noPath.c);
    expect(noPath.captured.status).toBe(400);

    const missing = ctx({ query: { path: 'gone.txt' } });
    await route.handler(missing.c);
    expect(missing.captured.status).toBe(404);
  });
});

describe('controller routes validate input before touching the session', () => {
  it('/agent-controller/stream rejects a message with no text and no files with 400', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/stream',
      'POST',
    );
    const { c, captured } = ctx({ body: { text: '  ', files: [] } });

    await route.handler(c);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('/agent-controller/approve rejects an unknown decision with 400', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/approve',
      'POST',
    );
    const { c, captured } = ctx();
    const withBody = {
      ...c,
      req: { ...c.req, json: () => Promise.resolve({ decision: 'maybe' }) },
    };

    await route.handler(withBody);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });

  // Core answers only the gate a toolCallId names; without one the decision resolves
  // nothing, so the route refuses it rather than reporting a no-op as success.
  it('/agent-controller/approve rejects a decision with no toolCallId with 400', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/approve',
      'POST',
    );
    const { c, captured } = ctx({ body: { decision: 'approve' } });

    await route.handler(c);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('/agent-controller/approve answers the gate the toolCallId names', async () => {
    const respondToToolApproval = vi.fn(() => ({ accepted: true as const }));
    const route = find(
      createControllerRoutes(
        deps({ getSession: async () => ({ respondToToolApproval }) as never }),
      ),
      '/agent-controller/approve',
      'POST',
    );
    const { c, captured } = ctx({ body: { decision: 'decline', toolCallId: 'call-7' } });

    await route.handler(c);

    expect(respondToToolApproval).toHaveBeenCalledWith({
      decision: 'decline',
      toolCallId: 'call-7',
    });
    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ ok: true });
  });

  it('/agent-controller/abort stops the run on the session (the Stop button)', async () => {
    const abort = vi.fn();
    const route = find(
      createControllerRoutes(deps({ getSession: async () => ({ abort }) as never })),
      '/agent-controller/abort',
      'POST',
    );
    const { c, captured } = ctx({ body: {} });

    await route.handler(c);

    expect(abort).toHaveBeenCalledOnce();
    expect(captured.status).toBe(200);
    expect(captured.body).toEqual({ ok: true });
  });

  it('/agent-controller/approve reports a gate core did not take as 409 with its reason', async () => {
    const respondToToolApproval = vi.fn(() => ({
      accepted: false as const,
      reason: 'stale_tool_call' as const,
    }));
    const route = find(
      createControllerRoutes(
        deps({ getSession: async () => ({ respondToToolApproval }) as never }),
      ),
      '/agent-controller/approve',
      'POST',
    );
    const { c, captured } = ctx({ body: { decision: 'approve', toolCallId: 'gone' } });

    await route.handler(c);

    expect(captured.status).toBe(409);
    expect(captured.body).toMatchObject({ reason: 'stale_tool_call' });
  });

  it('/agent-controller/answer rejects a non-string, non-array answer with 400', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/answer',
      'POST',
    );
    const { c, captured } = ctx();
    const withBody = {
      ...c,
      req: { ...c.req, json: () => Promise.resolve({ answer: 42 }) },
    };

    await route.handler(withBody);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('/agent-controller/answer rejects a plan decision that is neither approved nor rejected', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/answer',
      'POST',
    );
    const { c, captured } = ctx();
    const withBody = {
      ...c,
      req: { ...c.req, json: () => Promise.resolve({ plan: { action: 'maybe' } }) },
    };

    await route.handler(withBody);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('/agent-controller/stream rejects an empty message with 400', async () => {
    const getSession = vi.fn(() => Promise.reject(new Error('must not be called')));
    const route = find(
      createControllerRoutes(deps({ getSession })),
      '/agent-controller/stream',
      'POST',
    );
    const { c, captured } = ctx();
    const withBody = {
      ...c,
      req: { ...c.req, json: () => Promise.resolve({ text: '   ' }) },
    };

    await route.handler(withBody);

    expect(captured.status).toBe(400);
    expect(getSession).not.toHaveBeenCalled();
  });
});

describe('/agent-controller/approval-info', () => {
  // Mastra's built-in stream sends an approval with the tool's name and arguments only;
  // the card's "Always allow" category and the host's preview come from here.
  const route = (d = deps()) =>
    find(createControllerRoutes(d), '/agent-controller/approval-info', 'POST').handler;
  const controller = () =>
    Promise.resolve({
      getToolCategory: ({ toolName }: { toolName: string }) =>
        toolName === 'getWeather' ? 'read' : null,
    } as never);

  it("answers the tool's category and the host's preview", async () => {
    const approvalPreview = vi.fn(async () => ({ summary: 'Paris, today' }));
    const { c, captured } = ctx({
      body: { toolName: 'getWeather', args: { city: 'Paris' } },
      resourceId: 'alice',
    });
    await route(deps({ getAgentController: controller, approvalPreview }))(c as never);
    expect(captured.body).toEqual({ category: 'read', preview: { summary: 'Paris, today' } });
    expect(approvalPreview).toHaveBeenCalledWith({
      toolName: 'getWeather',
      args: { city: 'Paris' },
      resourceId: 'alice',
    });
  });

  it('answers a null category and no preview when there is none', async () => {
    const { c, captured } = ctx({ body: { toolName: 'deleteFile', args: {} } });
    await route(deps({ getAgentController: controller }))(c as never);
    expect(captured.body).toEqual({ category: null });
  });

  it('refuses a body without a tool name', async () => {
    const { c, captured } = ctx({ body: {} });
    await route()(c as never);
    expect(captured.status).toBe(400);
  });
});
