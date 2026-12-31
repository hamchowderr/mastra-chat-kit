# @mastra-chat-kit/server

**The reference server for [mastra-chat-kit](../../README.md) — the implementation
the chat layer's endpoint contract is written against.**

A stock `mastra dev` server does *not* satisfy that contract; it serves Mastra's own
`/api/agents/*` shape. This package registers the 14 routes the web layer and the
shadcn registry actually call, so it is what you point a consumer at, and what you
copy from when adding the contract to a server of your own. The contract itself is
specified in [`docs/registry.md`](../../docs/registry.md).

It is a **Mastra + Hono server on :4111**: an `AgentController` over a chat agent,
five subagents (code · research · writer · reviewer · data), a workspace sandbox
(filesystem + shell + browser), and libSQL for storage, threads, observability and
vector recall.

> **Setting the repo up for the first time?** Use the root
> [Getting started](../../README.md#-getting-started) — this is a pnpm workspace
> member and installing from inside it writes a second lockfile that can resolve
> versions dev and CI never tested. This file assumes the repo is already installed
> and covers what is specific to the server.

---

## Run it standalone

The root `pnpm dev` starts this server *and* the web app. To run only this one:

```bash
pnpm --filter @mastra-chat-kit/server dev
# → Mastra Studio at http://localhost:4111
```

Env lives in `packages/server/.env` (copy `.env.example`). Set `APP_SECRET` plus
model access: `CHAT_MODEL` is a `provider/model` string resolved by
[Mastra's model router](https://mastra.ai/models), so a single gateway key or a
per-provider key both work — no specific provider is required. Storage defaults to
a local libSQL file, so there is no database server and no Docker in dev.

Chat with the `chat` agent in Studio to verify everything works. Send:

> What files are in the workspace? Then create hello.txt with a short greeting.

Expected: the agent lists the workspace, then (after approval) writes the file.

---

## Reachability

Beyond the chat-kit contract, every registered agent is reachable through four
standard protocols. Once the dev server is running:

### REST API

Direct HTTP calls. The fastest path for n8n, Make, VAPI, LiveKit, or any HTTP-aware system.

```bash
curl -X POST http://localhost:4111/api/agents/chat/generate \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Hi, I need a quote"}]}'
```

For streaming responses, use `/stream` instead of `/generate`. Full OpenAPI spec at `/api/openapi.json`. Interactive docs at `/swagger-ui` (dev only).

#### Working memory (persist context per user)

Agents have **working memory** enabled (resource-scoped — see `src/mastra/lib/memory.ts`). For it to persist across a user's conversations, pass `memory.resource` (a stable user ID) and `memory.thread` (the conversation ID) in the body:

```bash
curl -X POST http://localhost:4111/api/agents/chat/generate \
  -H "Content-Type: application/json" \
  -d '{
    "messages":[{"role":"user","content":"Hi, I need a quote"}],
    "memory":{"resource":"user-alice-456","thread":"conversation-123"}
  }'
```

Without `memory.resource`, working memory falls back to thread-only (no cross-conversation persistence). Semantic recall is intentionally off. Storage uses the Mastra instance's `LibSQLStore`, which supports the `mastra_resources` table resource-scoping needs — no extra setup.

### A2A (Agent-to-Agent Protocol)

Google's open standard for agent-to-agent communication. JSON-RPC over HTTP.

```bash
# Get agent card
curl http://localhost:4111/api/.well-known/chat/agent-card.json

# Send a message (JSON-RPC)
curl -X POST http://localhost:4111/api/a2a/chat \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","messageId":"msg-1","role":"user","parts":[{"kind":"text","text":"Hi, I need a quote"}]}}}'
```

Use this when another agent (in CrewAI, LangGraph, ADK, or any A2A-compatible framework) needs to delegate work to this server's agents.

### MCP (Model Context Protocol)

Anthropic's open standard for agent-tool integration. This server's MCPServer exposes every agent as a callable tool at `/api/mcp/chat-kit/mcp`.

To use from Claude Desktop, add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "mastra-chat-kit": {
      "url": "http://localhost:4111/api/mcp/chat-kit/mcp"
    }
  }
}
```

Each agent appears as a tool named `ask_<agentId>`. Useful during development (call your own agent from your IDE) and for cross-system integration.

### Studio (visual UI + Editor)

Open `http://localhost:4111` in a browser. Studio provides:

- Interactive chat with each agent
- Trace inspection for every run
- Metrics dashboard (cost, latency, errors)
- **Agent Editor**: Non-developers iterate on agent instructions, prompts, and tools without touching code. Changes are versioned with draft/publish workflow.

The Editor is intended for product teams, prompt engineers, or subject-matter experts to tune behavior between deploys. Code-defined agents have read-only `id`, `name`, and `model` fields; everything else is editable through Studio.

For production deployment, secure Studio behind authentication. See [Mastra's auth docs](https://mastra.ai/docs/server/auth/overview).

---

## File Structure

```
packages/server/
├── src/
│   ├── lib/
│   │   └── env.ts                  # Zod-validated env loader — crashes on bad config
│   └── mastra/
│       ├── index.ts                # Boot: env → AIMock → Mastra; registers the route contract
│       ├── agents/
│       │   ├── chat.ts             # The agent the controller drives (+ its inline tools)
│       │   ├── code.ts             # Subagent: build/run in the sandbox
│       │   ├── research.ts         # Subagent: search the web + cite
│       │   ├── writer.ts           # Subagent: long-form drafting
│       │   ├── reviewer.ts         # Subagent: read-only audit
│       │   └── data.ts             # Subagent: versioned SQL (only when Dolt is on)
│       ├── lib/
│       │   ├── agent-controller.ts # AgentController + Session — the engine
│       │   ├── workspace.ts        # Filesystem + shell sandbox + browser
│       │   ├── storage.ts          # The one database: libSQL, or Postgres with DATABASE_URL
│       │   ├── memory.ts           # Shared Memory: vector + fastembed recall
│       │   ├── dolt.ts             # Optional versioned data, Git-style (mysql2)
│       │   ├── firecrawl.ts        # Optional web search: Firecrawl's MCP server (search + scrape)
│       │   ├── aimock.ts           # Routes LLM calls to AIMock when USE_AIMOCK=true
│       │   └── …                   # image-store, processors, thread-utils, workspace-files
│       └── tools/                  # Shared tools (dolt, schedule); inline tools live in agent files
├── tests/
│   ├── helpers/call-tool.ts        # Invoke a tool's execute() from a test, typed
│   ├── unit/                       # Pure logic — no LLM, no mock server
│   └── integration/                # Agent + controller flows through AIMock
├── fixtures/                       # AIMock fixtures (matched on turnIndex)
├── scripts/bake-studio.mjs         # Bakes Studio config for self-hosted serving
├── scripts/firecrawl-mock.ts       # Firecrawl's MCP server, mocked (tests + local runs)
├── scripts/capture-firecrawl-tools.ts # Refreshes fixtures/firecrawl-mcp-tools.json
├── prompts/                        # Parameterized prompts for AI coding agents
├── Dockerfile                      # Multi-stage; build context is the REPO ROOT
├── docker-compose.yml              # Production compose (+ .override / compose.dev.yml)
├── aimock.json                     # AIMock server config (pnpm dev:mock)
├── .env.example                    # All required env vars with comments
└── AGENTS.md / CLAUDE.md           # Conventions for AI coding agents
```

> CI lives at the **repo root** (`.github/workflows/`), not here — GitHub only reads
> workflows from the root, so a nested one never runs. There used to be one in this
> package; it was dead for exactly that reason and has been removed.

---

## Scripts

Run these **from `packages/server`**. From the repo root, prefix with
`pnpm --filter @mastra-chat-kit/server` — and install from the root either way,
never inside this package (a second lockfile is how the container ended up on an
untested dependency tree).

| Command | What it does |
|---|---|
| `pnpm dev` | Start Mastra Studio at localhost:4111 |
| `pnpm build` | Bundle for production (output → `.mastra/output/`) |
| `pnpm start` | Start production server (no Studio) |
| `pnpm typecheck` | TypeScript type check (zero-emit) |
| `pnpm setup:browser` | Download the Chromium the controller Browser panel drives (run once after install) |

---

## Adding a New Agent

1. Copy `src/mastra/agents/chat.ts` → `src/mastra/agents/my-agent.ts`
2. Rename the agent, update `id`, `instructions`, `model`, and tools
3. Register it in `src/mastra/index.ts` under `agents:`
4. Use `prompts/build-agent.md` with Claude Code to generate a complete agent from a description

---

## Docker

```bash
# Build
docker build -t my-agent:latest .

# Run
docker compose up -d

# Health check
curl http://localhost:4111/health
```

The compose stack keeps the libSQL DB on the `libsqldata` volume, so no host
database is involved. Prefer Postgres? Set `DATABASE_URL`; see `docs/postgres.md`.

---

## Deployment Notes

### Docker image

The image is based on `node:22-slim` (Debian). Storage + vectors run on libSQL;
observability uses DuckDB, whose native binaries need glibc — so `node:22-slim` is
required (do not switch to `node:22-alpine`). No Postgres in the runtime.

For typical VPS deployments (DigitalOcean, Hostinger, etc.) the image size is not a
concern — pulls take seconds and storage is cheap.

---

## Common Gotchas

| Symptom | Cause | Fix |
|---|---|---|
| `Invalid environment variables` on boot | Missing or malformed `.env` | Check each var listed in the error against `.env.example` |
| Threads/messages split or empty reads under `mastra dev` | A relative `file:` libSQL URL resolves against a shifting cwd | Use an absolute `TURSO_DATABASE_URL` (env.ts absolutizes `file:` URLs at load) |
| Agent not listed in Studio | Not registered in `mastra.agents` | Add to `src/mastra/index.ts` |
| Storage init error about missing `id` | `LibSQLStore`/`LibSQLVector` requires an `id` field | Pass `id: 'mastra-storage'` to the constructor |
| PostHog telemetry noise in restricted networks | Mastra runtime phones home on startup | Set `MASTRA_TELEMETRY_DISABLED=1` in `.env` |
| Prod libSQL auth errors | Turso needs a token | Set `TURSO_AUTH_TOKEN` alongside a `libsql://` `TURSO_DATABASE_URL` |
| Pino transport error in Docker | `pino-pretty` missing from production deps | Ensure it's in `dependencies`, not `devDependencies`, in any packages you add |
| Browser panel blank / screencast emits no frames | Chromium not installed, or `BROWSER_EXECUTABLE_PATH` points at a system Chrome (its launcher forks/detaches — `playwright-core` can't drive it headless) | Run `pnpm setup:browser` once; leave `BROWSER_EXECUTABLE_PATH` **unset** so browser-viewer uses its bundled Chromium |

---

## Environment Variables

See `.env.example` for the full list with comments. Minimum required:

- `APP_SECRET` — min 32 chars, generate with `openssl rand -hex 32`
- `TURSO_DATABASE_URL` — storage; defaults to `file:./mastra.db` for local dev (set a `libsql://` URL + `TURSO_AUTH_TOKEN` for Turso in prod)
- `DATABASE_URL` — Postgres instead of libSQL, when set (`docs/postgres.md`)
- At least one of: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`

Optional switches turn parts of the agent off — `WORKSPACE_SANDBOX`, `WORKSPACE_BROWSER`, `BROWSER_PROVIDER` (which browser), `SUBAGENT_CODE` / `_RESEARCH` / `_WRITER` /
`_REVIEW` / `_DATA`, `TOOL_GENERATE_IMAGE`, `TOOL_DEMO`. All default to on; see the root
README → *Switches, users and auth*. `MASTRA_JWT_SECRET` (shared with the web proxy) turns
on auth and one Session per signed-in user.

### Firecrawl web search

`FIRECRAWL_API_KEY` turns on web search that needs no sandbox or browser
(`src/mastra/lib/firecrawl.ts`):

- **Where the tools come from.** Firecrawl's own MCP server, `firecrawl-mcp`
  (`@mastra/firecrawl` is deprecated in its favour). Firecrawl hosts it at
  `https://mcp.firecrawl.dev/v2/mcp` (Streamable HTTP), and `@mastra/mcp`'s `MCPClient`
  connects to it with the key as an `Authorization: Bearer` header, so nothing is spawned
  in the container. `FIRECRAWL_MCP_URL` points it at a self-hosted `firecrawl-mcp`
  (`HTTP_STREAMABLE_SERVER=true`) instead.
- **Which tools.** The server lists about 27; the kit offers two: `firecrawl_search` and
  `firecrawl_scrape` (read one page). Crawl, map, agent, interact, monitors and the rest
  spend many credits per call, run long jobs or act on pages.
- **Narrowed inputs.** Their schemas are cut down before the agent sees them, and tools
  are rebuilt from the narrowed definitions (`listToolDefinitionsWithErrors` →
  `toolFromDefinition`). Removed: `alexandria` (paid data providers), `actions` (click,
  type, run JavaScript), `profile`, `proxy`, `jsonOptions`, `domainTools`, `toolDetail`,
  from scrape and from search's `scrapeOptions`. Search's `sources` is required and
  limited to `web` / `news` / `images`, because with an API key Firecrawl searches
  `web` + `alexandria` when it is omitted. The schemas forbid extra properties, so a call
  that sends a removed input fails validation and never reaches Firecrawl.
- **Who gets them.** They are the AgentController's `tools`, so the chat agent has them on
  every run and the research subagent takes them through `allowedControllerTools`. The
  research subagent is offered whenever Firecrawl is on, even with the sandbox and
  browser off. The composer's Search toggle tells the agent to use them.
- **Approvals.** Both are in the `read` category and auto-allowed, so they show no
  approval card, and Plan mode can use them.
- **Failures.** If the server can't be reached or rejects the key, runs have no
  Firecrawl tools for the next 60s and carry on, without waiting on the server again. A
  failed call (no credits left, a bad URL) comes back to the agent as a tool error.
- **Connection.** The key is only sent to the configured host (`allowedHosts`). The
  controller's `firecrawl` interval handler discovers the tools at start-up and closes
  the connection when Mastra shuts down (SIGINT/SIGTERM destroy the controller).

Tests mock Firecrawl with AIMock's MCP mock (`scripts/firecrawl-mock.ts`), which lists
the tools a real `firecrawl-mcp` lists (`fixtures/firecrawl-mcp-tools.json`, refreshed by
`scripts/capture-firecrawl-tools.ts`). To run the server against it, start
`pnpm exec tsx scripts/firecrawl-mock.ts 4021` and set
`FIRECRAWL_MCP_URL=http://127.0.0.1:4021/mcp` with any `FIRECRAWL_API_KEY`.

### Firecrawl hosted browser

`BROWSER_PROVIDER=firecrawl` (or unset, with `FIRECRAWL_API_KEY` set and
`WORKSPACE_SANDBOX=false`) gives the agent a browser that runs at Firecrawl
(`src/mastra/lib/firecrawl-browser.ts`):

- **Provider.** `@mastra/browser-firecrawl`'s `FirecrawlBrowser`, a Mastra SDK browser
  provider. It creates [Browser Sandbox](https://docs.firecrawl.dev/features/browser)
  sessions with the Firecrawl API and drives them over CDP with `@mastra/agent-browser`'s
  tools (`browser_goto`, `browser_snapshot`, `browser_click`, …). Nothing runs on the host.
- **Where it sits.** On the AgentController's `browser`, not in the workspace. A workspace
  browser goes to every agent built with that workspace, and the controller runs
  subagents with no approval gate, so the writer, review and research subagents would get
  page actions unasked. The research subagent reads pages with `firecrawl_scrape`.
- **Approvals.** `browser_goto`, `browser_back`, `browser_snapshot`,
  `browser_screenshot`, `browser_scroll` and `browser_wait` are in the `read` category
  and in Plan mode. All but `browser_goto` are auto-allowed, so opening a new site asks
  first; but an auto-allowed one (snapshot, scroll, back, …) still starts a billed
  session, or reopens one after the run that had it ended, with no card. `browser_close`
  is auto-allowed. The page actions (`browser_click`, `_type`, `_press`, `_select`,
  `_hover`, `_dialog`, `_drag`, `_tabs`) have no category, so each call asks, and an
  "Always allow" approves only that call. `browser_evaluate` (JavaScript in the page) is
  not offered: the provider is built with `excludeTools`.
- **Forked subagents and resumed Plan runs.** A forked subagent is the chat agent itself,
  run with no approval gate, and a run resumed after an approval loses its mode's
  allowlist in the controller. An input processor on the chat agent
  (`src/mastra/lib/tool-scope.ts`) sets `activeTools` on each step: a forked run gets
  only `FORKED_RUN_TOOLS` (auto-allowed tools and reads, without `browser_goto`; no
  edits, shell, deletes or page actions, with either browser), and a Plan run keeps
  Plan mode's allowlist after a resume. A tool left out is not offered, and a call to it
  returns "not found".
- **Loading.** `lib/firecrawl-browser.ts` is imported only when this provider is chosen,
  so the default setup does not load `@mastra/browser-firecrawl`. The tool names and
  their rules are plain lists in `lib/tool-categories.ts`, checked against the
  provider's real `getTools()` in tests.
- **Image size.** `agent-browser` (a required peer) ships its CLI for five platforms in
  its own package (about 33 MB), and `mastra build` installs it whole, so the container
  carries all five; the provider does not use the CLI. The package has no supported way
  to install a single platform's binary.
- **Sessions.** One per conversation thread (`scope: 'thread'`). A run's sessions close
  when it ends (`agent_end`, unless it is parked on an approval or a question), and every
  session closes when the server stops (the controller's `firecrawl` interval handler).
  Firecrawl ends one after `FIRECRAWL_BROWSER_TTL` seconds, or
  `FIRECRAWL_BROWSER_IDLE_TTL` idle seconds, in case neither runs.
- **Browser panel.** `/browser/screencast` streams the user's current thread with the
  provider's own CDP screencast. Opening the panel never starts a session: until the
  agent opens the browser it answers 503 (with the provider, so the panel says so), the
  stream ends with the run, and the panel offers "Try again" after either.

Tests mock Firecrawl's browser API with `scripts/firecrawl-browser-mock.ts`, where each
session is a local headless Chrome reached over CDP. It needs a Chrome
(`BROWSER_EXECUTABLE_PATH`, `pnpm setup:browser`, or an installed Chrome). To run the
server against it, start `pnpm exec tsx scripts/firecrawl-browser-mock.ts 4023` and set
`FIRECRAWL_API_URL=http://127.0.0.1:4023` with `FIRECRAWL_API_KEY=fc-test-key`.

---

## For AI Coding Agents

See `AGENTS.md` for conventions, boot order, import rules, and things to never do.
