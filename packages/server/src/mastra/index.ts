// 1. Env validation FIRST — crashes process if misconfigured
import { env } from '../lib/env';

// 2. AIMock provider switch — must run before any AI SDK client constructs
import { configureAIMock } from './lib/aimock';

configureAIMock();

// 3. Mastra imports — agents/tools constructed below now see the right base URLs
import { Mastra } from '@mastra/core/mastra';
import type { MastraMCPToolset } from '@mastra/core/server';
import { MastraCompositeStore } from '@mastra/core/storage';
import { DuckDBStore } from '@mastra/duckdb';
import { MastraEditor } from '@mastra/editor';
import { fastembed } from '@mastra/fastembed';
import { PinoLogger } from '@mastra/loggers';
import { MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability';
import { KNOWLEDGE_ROUTES, MASTRA_KNOWLEDGE_PRINCIPALS_KEY } from '@mastra/server/server-adapter';
import { embed } from 'ai';
import { chatAgent } from './agents/chat';
import {
  CHAT_RESOURCE_ID,
  getAgentStatus,
  getChatAgentController,
  getChatAgentControllerInstance,
  getChatBrowser,
  getChatSession,
  getChatThreadSession,
  specialists,
  startChatGroup,
  WORKSPACE_ROOT,
} from './lib/agent-controller';
import { createAgentSeats } from './lib/agent-seats';
import { createServerAuth } from './lib/auth';
import {
  applyTestData,
  chatKnowledge,
  chatKnowledgeEdits,
  chatKnowledgeMap,
  copyChatKnowledge,
  KNOWLEDGE_SCOPE,
} from './lib/chat-knowledge';
import { doltConfigured, ensureDatabase } from './lib/dolt';
import { features } from './lib/features';
import { getImage } from './lib/image-store';
import { createMcpServer } from './lib/mcp';
import { getSharedStore, getSharedVector, MESSAGE_VECTOR_INDEX } from './lib/memory';
import { specialistModeId, threadAgentsFor } from './lib/specialist-modes';
import { commandSystem } from './lib/workspace';
import { readWorkspaceFile, readWorkspaceTree } from './lib/workspace-files';
// The AgentController route contract, split by surface — see routes/. The modules
// are FACTORIES over a dependency contract (routes/types.ts) rather than importers
// of this file's wiring: the routes are the portable half (the HTTP contract the
// web layer speaks), everything below is this repo's reference implementation.
// Handlers reach the Mastra instance through the Hono context (`c.get('mastra')`),
// never by importing it from here, which would be circular.
import { createControllerRoutes } from './routes/controller';
import { controllerGuard } from './routes/controller-guard';
import { createKnowledgeRoutes } from './routes/knowledge';
import { createKnowledgeMapRoutes } from './routes/knowledge-map';
import { createMonitorRoutes } from './routes/monitor';
import { createThreadRoutes } from './routes/threads';
import type { ChatServerDeps } from './routes/types';
import { createWorkspaceRoutes } from './routes/workspace';

// Bootstrap the versioned Dolt database on first boot (no-op if Dolt isn't configured).
if (doltConfigured) {
  await ensureDatabase();
}

const mcpServer = createMcpServer();

// libSQL is the primary store (default/editor/memory domains + vectors). Local dev
// uses a file: DB — no server, no Docker; prod points TURSO_DATABASE_URL at a
// libsql:// Turso URL with TURSO_AUTH_TOKEN. libSQL has native vector search (no
// pgvector); only the observability OLAP domain uses DuckDB (see the composite
// store below). To switch the whole kit to Postgres instead, see docs/postgres.md.
// The ONE shared libSQL store — same instance the agents' Memory and the controller
// AgentController use, so threads/messages never split across DB files.
// libSQL serves the default/editor/memory domains + vectors; DuckDB serves ONLY
// the observability (OLAP) domain that Studio's Metrics/Logs query — libSQL can't
// back those views on core 1.52, so they'd read "not available". Memory + the
// controller use the same LibSQLStore (getSharedStore) directly, and the composite's
// `default` IS that instance, so threads/messages stay on one libSQL DB.
const storage = new MastraCompositeStore({
  id: 'composite-storage',
  default: getSharedStore(),
  domains: {
    observability: await new DuckDBStore().getStore('observability'),
  },
});

// JWT auth: when MASTRA_JWT_SECRET is set, gate all /api/* routes AND Studio
// behind a Bearer JWT signed with the shared secret. `/health` and `/api/auth/*`
// stay public (so healthchecks and the Studio login screen still work). Leave
// the secret unset for open local dev. Shared-secret only — no external provider.
// NB: name this `serverConfig`, not `server` — `mastra dev`'s generated entry
// declares its own top-level `server`, which collides in the bundler ("symbol
// 'server' has already been declared"). `mastra build` doesn't hit it.
const system = commandSystem();
// This repo's implementation of the route contract. A consumer installing the
// routes into their own Mastra project supplies their own object of this shape —
// their controller, their workspace, their vector index — and gets the same
// endpoints. See routes/types.ts for what each field is for.
const chatServerDeps: ChatServerDeps = {
  getSession: getChatSession,
  getAgentController: getChatAgentController,
  getThreadSession: getChatThreadSession,
  // Group threads' members speak in their specialists' modes (lib/specialist-modes.ts).
  threadAgents: threadAgentsFor(specialists(features)),
  ...(features.workThreads ? { startGroup: startChatGroup } : {}),
  agentId: 'chat',
  workspace: {
    root: WORKSPACE_ROOT,
    readTree: readWorkspaceTree,
    readFile: readWorkspaceFile,
  },
  getImage,
  agentSeats: createAgentSeats(
    () => getSharedStore().getStore('memory'),
    ['chat', ...specialists(features).map((s) => s.id)],
  ),
  getBrowser: getChatBrowser,
  monitor: {
    getTracker: async () => getAgentStatus(await getChatAgentController()),
    defaultResourceId: CHAT_RESOURCE_ID,
    ...(system ? { commandSystem: system } : {}),
  },
  ...(features.knowledge
    ? {
        knowledge: {
          instance: chatKnowledge,
          orgScope: KNOWLEDGE_SCOPE,
          defaultResourceId: CHAT_RESOURCE_ID,
        },
      }
    : {}),
  // fastembed is a LOCAL ONNX model — querying the sidebar costs no API spend.
  search: {
    embed: async (query) => (await embed({ model: fastembed, value: query })).embedding,
    query: (embedding, topK, resourceId) =>
      getSharedVector().query({
        indexName: MESSAGE_VECTOR_INDEX,
        queryVector: embedding,
        topK,
        filter: { resource_id: resourceId ?? CHAT_RESOURCE_ID },
      }),
  },
  // Models the composer's picker may request. Keep in sync with web `MODELS` in
  // components/chat/composer.tsx. An id not listed here falls back to the agent's
  // own `model: env.CHAT_MODEL` rather than erroring.
  modelAllowlist: new Set([
    'anthropic/claude-sonnet-4-6',
    'anthropic/claude-opus-4-8',
    'anthropic/claude-haiku-4-5',
    'openai/gpt-4.1-mini',
    'openai/gpt-4o-mini',
    'openai/gpt-4.1-nano',
  ]),
};

const auth = createServerAuth(env.MASTRA_JWT_SECRET, CHAT_RESOURCE_ID);

/** The slice of the Hono context the Knowledge principals middleware touches. */
type KnowledgeRouteContext = {
  get(key: 'requestContext'): { set(key: string, value: unknown): void } | undefined;
};

const serverConfig = {
  apiRoutes: [
    ...createThreadRoutes(chatServerDeps),
    ...createControllerRoutes(chatServerDeps),
    ...createKnowledgeRoutes(chatServerDeps),
    ...createKnowledgeMapRoutes(
      features.knowledge
        ? {
            source: chatKnowledgeMap,
            edits: chatKnowledgeEdits(CHAT_RESOURCE_ID),
            defaultResourceId: CHAT_RESOURCE_ID,
            onError: (error) =>
              mastra.getLogger().error('Reading the knowledge map failed', { error }),
          }
        : undefined,
    ),
    ...createMonitorRoutes(chatServerDeps),
    ...createWorkspaceRoutes(chatServerDeps),
    // Studio's Knowledge page: a read-only tree, graph and search over the pages, served
    // under /api/knowledge and gated by the same auth as the rest of /api/*.
    ...(features.knowledge ? KNOWLEDGE_ROUTES : []),
  ],
  // With auth on, the Knowledge routes refuse a caller whose Knowledge principals aren't
  // set. The only callers holding a token are the web proxy, which forwards none of these
  // routes, and operators with the shared secret, who can mint a token for any user
  // anyway, so each one reads the whole instance. Without auth the routes read
  // everything regardless (local dev only).
  middleware: [
    // Scope Mastra's built-in /api/agent-controller routes to the signed-in user.
    controllerGuard({
      controllerId: 'chat',
      defaultResourceId: CHAT_RESOURCE_ID,
      auth,
      modelAllowlist: chatServerDeps.modelAllowlist,
      // The chat's own modes, and each specialist's (talk to one directly).
      modeIds: new Set([
        'chat',
        'plan',
        ...specialists(features).map((s) => specialistModeId(s.id)),
      ]),
    }),
    {
      path: '/api/knowledge/*',
      handler: async (c: KnowledgeRouteContext, next: () => Promise<void>) => {
        c.get('requestContext')?.set(MASTRA_KNOWLEDGE_PRINCIPALS_KEY, 'all');
        await next();
      },
    },
  ],
  ...(auth ? { auth } : {}),
  // Core 1.83 serves a built-in MCP server at /api/mcp in production whenever
  // `server.auth` is set, with every toolset by default (memory, observability,
  // stored agents...). Narrow it to what the chat kit means to expose.
  mcp: { toolsets: ['agents', 'workflows'] satisfies MastraMCPToolset[] },
};

export const mastra = new Mastra({
  server: serverConfig,
  agents: { chat: chatAgent },
  // Registered so the controller runs on THIS Mastra (and its observability). Left
  // unregistered, its init() moves chatAgent onto an internal Mastra with no
  // tracing, and no run creates spans (mastra-chat-kit-9m3).
  agentControllers: { chat: getChatAgentControllerInstance() },
  // Registered so Studio's Knowledge explorer (KNOWLEDGE_ROUTES) can browse it. The
  // instance has its own store (the shared libSQL one), so agents use it either way.
  ...(features.knowledge ? { knowledge: { main: chatKnowledge } } : {}),
  mcpServers: { baseMcp: mcpServer },
  storage,
  logger: new PinoLogger({
    name: 'Mastra',
    level: env.LOG_LEVEL,
  }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'mastra',
        exporters: [new MastraStorageExporter()],
        spanOutputProcessors: [new SensitiveDataFilter()],
      },
    },
  }),
  editor: new MastraEditor(),
});

// Copy new files of KNOWLEDGE_DIR into Knowledge before serving. A failed copy is logged and
// the pages already stored still serve.
if (features.knowledge) {
  await copyChatKnowledge().then(
    (counts) => {
      if (counts)
        mastra.getLogger().info('Knowledge folder copied', { dir: env.KNOWLEDGE_DIR, ...counts });
    },
    (error: unknown) => mastra.getLogger().error('Copying the knowledge folder failed', { error }),
  );
  await applyTestData().then(
    (counts) => {
      if (counts.added || counts.removed)
        mastra.getLogger().info('Knowledge test data changed', counts);
    },
    (error: unknown) => mastra.getLogger().error('Knowledge test data failed', { error }),
  );
}
