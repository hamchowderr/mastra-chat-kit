import { describe, expect, it, vi } from 'vitest';
import { WORK_THREAD_KEY } from '../../src/mastra/lib/work-thread-info';
import { createControllerRoutes } from '../../src/mastra/routes/controller';
import { createKnowledgeRoutes } from '../../src/mastra/routes/knowledge';
import { createMonitorRoutes } from '../../src/mastra/routes/monitor';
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
  it('registers all 17 endpoints the kit serves itself', () => {
    const d = deps();
    const knowledge = deps({
      knowledge: {
        instance: {} as never,
        orgScope: 'org:test',
        defaultResourceId: 'shared',
      },
    });
    const all = [
      ...createThreadRoutes(d),
      ...createControllerRoutes(d),
      ...createWorkspaceRoutes(d),
      ...createKnowledgeRoutes(knowledge),
      ...createMonitorRoutes(
        deps({ monitor: { getTracker: async () => undefined, defaultResourceId: 'shared' } }),
      ),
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
        'POST /agent-controller/threads/:id/branch',
        'GET /agent-controller/schedules',
        'POST /agent-controller/schedules/:id/resume',
        'GET /agent-controller/knowledge/search',
        'GET /agent-controller/monitor',
        'GET /agent-controller/monitor/costs',
        'GET /images/:id',
        'GET /workspace/files',
        'GET /workspace/file',
        'GET /browser/screencast',
      ]),
    );
    expect(all).toHaveLength(17);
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

describe('GET /agent-controller/monitor/costs', () => {
  const route = () =>
    find(
      createMonitorRoutes(
        deps({ monitor: { getTracker: async () => undefined, defaultResourceId: 'shared' } }),
      ),
      '/agent-controller/monitor/costs',
      'GET',
    ).handler;
  // A context whose Mastra has an observability store answering getMetricBreakdown.
  const withStore = (store: unknown, resourceId?: string) => {
    const { c, captured } = ctx(resourceId ? { resourceId } : {});
    const get = c.get;
    (c as { get: (k: string) => unknown }).get = (key: string) =>
      key === 'mastra' ? { getStorage: () => ({ getStore: async () => store }) } : get(key);
    return { c, captured };
  };

  it("sums Mastra's token metrics per thread for the caller only", async () => {
    const calls: Array<{ filters: Record<string, unknown>; groupBy: string[] }> = [];
    const store = {
      getMetricBreakdown: async (args: { filters: Record<string, unknown>; groupBy: string[] }) => {
        calls.push(args);
        return {
          groups: [
            { dimensions: { threadId: 't1' }, value: 12_000, estimatedCost: 0.42, costUnit: 'usd' },
            { dimensions: { threadId: 't2' }, value: 800 },
            { dimensions: { threadId: null }, value: 5 },
          ],
        };
      },
    };
    const { c, captured } = withStore(store, 'u-alice');
    await route()(c as never);
    expect(calls[0]?.groupBy).toEqual(['threadId']);
    expect(calls[0]?.filters).toMatchObject({ resourceId: 'u-alice', entityType: 'agent' });
    expect(captured.body).toEqual({
      costs: { t1: { tokens: 12_000, cost: 0.42, unit: 'usd' }, t2: { tokens: 800 } },
    });
  });

  it('uses the shared user without auth, and answers empty without a store', async () => {
    const calls: Array<{ filters: Record<string, unknown> }> = [];
    const store = {
      getMetricBreakdown: async (args: { filters: Record<string, unknown> }) => {
        calls.push(args);
        return { groups: [] };
      },
    };
    const first = withStore(store);
    await route()(first.c as never);
    expect(calls[0]?.filters.resourceId).toBe('shared');
    const none = withStore(undefined);
    await route()(none.c as never);
    expect(none.captured.body).toEqual({ costs: {} });
  });
});

describe('/agent-controller/threads — who a chat is with', () => {
  it('lists a group with its members, and any other chat with its mode', async () => {
    const members = [
      { id: 'writer', name: 'Writer' },
      { id: 'review', name: 'Reviewer' },
    ];
    const thread = (id: string, metadata: Record<string, unknown>) => ({
      id,
      title: id,
      createdAt: 0,
      updatedAt: 0,
      metadata: { currentModeId: 'as-writer', ...metadata },
    });
    const list = async () => [
      thread('group', { [WORK_THREAD_KEY]: { parentThreadId: 'm', status: 'done', members } }),
      thread('direct', {}),
    ];
    const getSession = async () => ({ thread: { list } }) as never;
    const { c, captured } = ctx();
    await find(
      createThreadRoutes(deps({ getSession })),
      '/agent-controller/threads',
      'GET',
    ).handler(c);

    const { threads } = captured.body as { threads: Array<Record<string, unknown>> };
    expect(threads.find((t) => t.id === 'group')).toMatchObject({ group: true, members });
    expect(threads.find((t) => t.id === 'group')).not.toHaveProperty('modeId');
    expect(threads.find((t) => t.id === 'direct')).toMatchObject({ modeId: 'as-writer' });
    expect(threads.find((t) => t.id === 'direct')).not.toHaveProperty('members');
  });
});
