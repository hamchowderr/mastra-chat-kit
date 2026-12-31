<div align="center">

# 💬 mastra-chat-kit

### An open-source chat app and agent server for Mastra's Agent Harness.

mastra-chat-kit is a free, open-source **workspace** — a Next.js chat frontend and a
Mastra agent server, already wired to each other — that helps you build agent
applications where the agent's work is visible and approved rather than hidden
behind a text stream. Clone it and the whole stack runs. Or install just the chat
layer into a project you already have.

<p align="center">
  <a href="#-features"><strong>Features</strong></a> ·
  <a href="#-getting-started"><strong>Getting started</strong></a> ·
  <a href="#-install-the-chat-layer"><strong>Install the chat layer</strong></a> ·
  <a href="#-agentcontroller-capabilities"><strong>Capabilities</strong></a> ·
  <a href="#️-deployment"><strong>Deploy</strong></a> ·
  <a href="#-faq"><strong>FAQ</strong></a>
</p>

[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Status: active](https://img.shields.io/badge/status-active-brightgreen)]()
[![Node: 22+](https://img.shields.io/badge/node-22%2B-339933?logo=node.js&logoColor=white)](#-getting-started)
[![Built on Mastra](https://img.shields.io/badge/built%20on-Mastra-000)](https://mastra.ai)
[![AI SDK v7](https://img.shields.io/badge/AI%20SDK-v7-000?logo=vercel)](https://ai-sdk.dev)
[![Storage: libSQL / Turso](https://img.shields.io/badge/storage-libSQL%20%2F%20Turso-4ff8d4)](https://turso.tech)

</div>

![The kit running the Agent Controller — conversation sidebar, the chat, and the agent workbench open on Files](docs/workbench.png)

<div align="center"><sub>Sidebar │ chat │ workbench. The right rail is the agent's live workspace — Files, Terminal, Browser, Memory, Schedules.</sub></div>

---

## 💬 What a session looks like

The thing that makes this a *controller* and not a chat box: **the agent's work is visible and gated.** Tools do not silently run — they surface as a card and wait.

<details open>
<summary><b>"What's the weather in Los Angeles?"</b> — a tool call, paused for approval</summary>

<br>

![A pending tool approval — the reasoning steps, the getWeather tool mid-run, and the approval card with its real arguments](docs/approval.png)

Three things are on screen at once, each a different AI Element driven by a different controller event:

1. **Steps** — the agent's reasoning trace (`Called getWeather`)
2. **A live tool chip** — `getWeather` with its status, whose arguments streamed in token by token before the call settled
3. **The approval gate** — `Run getWeather?` with the exact arguments, and **Approve / Reject**

Nothing has executed yet. The controller run is parked server-side on an open SSE connection; approving resumes that same session, and the tool result flows back into the transcript.

</details>

<details>
<summary><b>"Use the code subagent to create hello.txt"</b> — delegation to a specialist</summary>

<br>

The chat agent recognises the intent and hands off to the **code** subagent — a real specialist with its own instructions, model, and tools, including a shell it can actually run commands in. The subagent's file write lands in the shared workspace, so the workbench's **Files** tab reflects it live, and the **Terminal** tab shows the shell output the run produced.

Same pattern for **research** (search the web + cite), **writer** (long-form drafting), **review** (read-only audit), and **data** (versioned SQL).

</details>

> Both walkthroughs are from real runs against [AIMock](https://aimock.copilotkit.dev) fixtures, so the screenshots are reproducible with no API spend — see [Screenshots](#-screenshots). Wording varies with the model you point it at.

---

## ✨ Features

- **[Mastra](https://mastra.ai) Agent Harness** (the `AgentController` class)
  - Every side-effecting tool pauses for approve / decline before it runs — human-in-the-loop is the default posture, not a feature you bolt on
  - Subagents, plan modes, goals, task tracking, observational memory and cron schedules, all agent-driven
  - A real workspace the agent drives: filesystem, shell sandbox, and a headless browser
- **[AI SDK v7](https://ai-sdk.dev) + [AI Elements](https://ai-sdk.dev/elements)**
  - ~50 controller events already mapped onto the element that renders each one — the plumbing between "an agent streams text" and "an agent shows you a plan, asks a question, and delegates"
  - [shadcn/ui](https://ui.shadcn.com) on Radix, styled with [Tailwind](https://tailwindcss.com) 4; ships no `cssVars`, so it inherits your theme
- **Installable, not copy-pasted**
  - `shadcn add` pulls the chat layer into any project, so fixes flow to consumers instead of drifting across forks
  - The engine is UI-free — bring your own frontend and render it over one hook
- **Zero-friction storage**
  - Memory, threads, observability and vector search all on [libSQL](https://turso.tech): a local `file:` DB in dev with no Docker and no server, a Turso URL in prod
  - Embeddings run locally via [fastembed](https://github.com/qdrant/fastembed) — no embedding API
- **Provider-agnostic**
  - `CHAT_MODEL` is a `provider/model` string resolved by [Mastra's model router](https://mastra.ai/models) — 600+ models across 40+ providers, one gateway key or one key per provider
- **Testable before it costs anything**
  - Unit, integration, component and e2e tiers all run against deterministic [AIMock](https://aimock.copilotkit.dev) fixtures
  - Real provider keys are absent by design, so an accidental live call fails loudly instead of billing you

---

## 🧰 AgentController capabilities

Every capability is **agent-driven** — no manual buttons; the agent calls the right tool when it recognises the intent. Open **`/events`** in the app for the full event map with a copy-paste prompt per capability.

| Capability | What it does | Try it |
|---|---|---|
| **Tool approvals (HITL)** | Every side-effecting tool pauses for approve / decline before it runs. | *"What's the weather in Tokyo?"* |
| **Modes** (Chat / Plan) | The agent proposes a plan, then switches to Chat to execute it on approval. | *"Propose a plan to add a dark-mode toggle, then wait for approval."* |
| **Goals** | A standing objective the agent iterates toward; a judge scores each turn until it passes. | *"Keep refining a haiku about the ocean until it's excellent."* |
| **Subagents** | Delegates to a specialist — **code** (build/run in the sandbox), **research** (search the web + cite), **writer** (long-form), **review** (read-only audit), **data** (versioned SQL, when Dolt is on) — each with its own instructions, model, and tools. | *"Use the code subagent to create hello.js that prints 1–10, then run it."* |
| **ask_user** | On a genuinely ambiguous request the agent asks *you* a question and resumes with the answer. | *"Deploy my app."* |
| **Task tracking** | Multi-step work rendered as a live checklist. | *"Plan and build a tiny counter in tracked steps."* |
| **Observational memory** | A background Observer distills durable facts across chats (the Memory panel). | *have a short back-and-forth* |
| **Schedules** | Recurring, persisted cron runs that survive a restart. | *"Remind me every morning to check the changelog."* |
| **Work threads** | The agent hands a piece of work to a thread of its own, which runs while the chat stays free and reports back when it finishes or needs you (the `chat-project` skin). | *"Start a thread to plan the spring newsletter."* |
| **Workspace** | A real filesystem + shell sandbox + browser the agent and its subagents drive. | *"Use the code subagent to create notes.txt."* |
| **Live tool streaming** | Tool arguments stream into an input-streaming Tool before the call settles. | *(fires on any tool call)* |
| **Semantic search** | The sidebar searches message bodies via a local embedding index. | *type in the sidebar search* |

![The in-app /events page — all 54 controller events mapped to the AI Element each drives, with a copy-paste prompt to trigger it live](docs/events.png)

---

## 🚀 Getting started

**Prerequisites:** Node.js 22+ · pnpm 10+ · one model provider key. **No Docker, no Postgres** — storage defaults to a local `file:` libSQL DB.

```bash
# 1. Install all workspace deps
pnpm install

# 2. Configure the server env
cp packages/server/.env.example packages/server/.env
#   Set APP_SECRET (openssl rand -hex 32) + model access. CHAT_MODEL is a
#   `provider/model` string resolved by Mastra's model router. Two ways to key it:
#     • GATEWAY (one key, every provider, swap models freely):
#         AI_GATEWAY_API_KEY     + CHAT_MODEL=vercel/…   (Vercel AI Gateway), or
#         MASTRA_GATEWAY_API_KEY + CHAT_MODEL=mastra/…   (Mastra Gateway)
#     • DIRECT (one key per provider):
#         ANTHROPIC_API_KEY + anthropic/…, OPENAI_API_KEY + openai/…, etc.
#   Leave TURSO_DATABASE_URL as-is for the local file: DB.

# 3. Configure the web env — optional locally, REQUIRED to deploy
cp packages/web/.env.local.example packages/web/.env.local
#   Only MASTRA_SERVER_URL matters, and it defaults to http://localhost:4111,
#   so `pnpm dev` works without this. On a deployment the fallback resolves to
#   nothing and every proxied request fails, without a build or deploy error.

# 4. Run server (:4111) + web (:3000) together
pnpm dev
```

Open `http://localhost:3000` for the chat and `/events` for the controller event → element map, with a copy-paste prompt per capability.

![The chat on first open — conversation sidebar, suggested prompts, and the composer with its model and web-search controls](docs/empty-state.png)

<div align="center"><sub>First open. The suggested prompts each trigger a different controller capability; the workbench opens from the control in the top-right gutter.</sub></div>

**Zero-cost dev.** Run against AIMock instead of a real provider:

```bash
pnpm --filter @mastra-chat-kit/server dev:mock    # AIMock on :4010
# then set USE_AIMOCK=true in packages/server/.env and start the server
```

> **Loading env in dev:** a plain `.env` works everywhere. We inject secrets with **[Infisical](https://infisical.com)** instead of a committed file — `infisical run --path=/<project> -- pnpm dev` — so nothing sensitive lands on disk.

---

## 📦 Install the chat layer

### Prerequisites — both are required

```bash
npx shadcn@latest init --base radix
```

Then confirm `components.json` says `"iconLibrary": "lucide"`.

| Requirement | Why | If you get it wrong |
|---|---|---|
| **`--base radix`** | The upstream Vercel AI Elements this kit depends on are authored against Radix and don't survive the CLI's Base UI transform. | 14 type errors, in upstream files |
| **`iconLibrary: lucide`** | Every component here imports `lucide-react`. On `hugeicons`, shadcn's own `ui/spinner.tsx` fails to typecheck. | 1 type error, failed build |

> A bare `npx shadcn@latest init` gives you **Base UI**, not Radix — since CLI 4.x, `--defaults` resolves to `--preset=base-nova`. This kit's own components port to either base fine (the CLI rewrites `asChild` to Base UI's `render`); it's the upstream elements that don't.

Verified end-to-end on shadcn CLI 4.16.0 / Next 16.2.6: with both prerequisites met, a fresh install typechecks with **0 errors** and `next build` **exits 0**.

### Install

Add the namespace to `components.json`, then install:

```jsonc
// components.json
"registries": { "@mastra-chat-kit": "https://mastra-chat-kit-registry.vercel.app/r/{name}.json" }
```

```bash
npx shadcn@latest add @mastra-chat-kit/chat           # the full shell
npx shadcn@latest add @mastra-chat-kit/chat-minimal   # or the embeddable one
npx shadcn@latest add @mastra-chat-kit/chat-panel     # or a docked side panel
npx shadcn@latest add @mastra-chat-kit/chat-project   # or a main chat that starts threads
```

`chat` lands **34 files from this registry** — 9 shell components, the shared tool
renderers, 14 `app/api/*` proxy routes plus the proxy lib, the 4-file `chat-engine`,
and our 5 vendored AI Elements — plus the upstream AI Elements and shadcn/ui
primitives they resolve to.

Then mount a shell and point it at a server:

```tsx
import { ChatSwitcher } from '@/components/chat/chat-switcher';    // sidebar │ chat │ workbench
// or
import { MinimalChat } from '@/components/chat-minimal/minimal-chat'; // just the conversation
// or
import { ChatPanel } from '@/components/chat-panel/chat-panel';       // a docked side panel
// or
import { ProjectChat } from '@/components/chat-project/project-chat'; // main chat + work threads
```

```bash
# .env.local
MASTRA_SERVER_URL=http://localhost:4111
```

The UI is **pure frontend** — it talks to a Mastra server over the same-origin route handlers it installed. Note that a stock `mastra dev` server does *not* expose the shape those routes expect; it serves Mastra's own `/api/agents/*`. This repo's `packages/server` registers the full contract and is the reference implementation. The 17-endpoint contract is in [`docs/registry.md`](docs/registry.md).

### One engine, swappable skins

The look and the engine are separate registry items, so you can change the first
without losing the second:

| Item | What it is |
|---|---|
| `chat-engine` | The brains — SSE client, transcript reducer, and the hooks that own every `/api/*` call. **UI-free: imports only React.** |
| `chat-tool-views` | Shared renderers turning real tool output into elements. Used by every skin. |
| `agent-face` | Each agent's own shape, color and face, beside its name. |
| `chat` · `chat-minimal` · `chat-panel` | Just the looks. None depends on another. |

All three skins drive the **same** `AgentController` session — same threads, same tool
approvals, same subagents, same workspace. Another skin is one file rendering over
`useAgentControllerChat()`; `docs/registry.md` covers how, and the build fails if a
skin imports another skin or forgets a shared dependency.

Colors and fonts need no work: the registry ships **no** `cssVars`, so every skin
inherits your project's own shadcn theme.

> **Being straight about this:** `chat` and `chat-minimal` differ in *layout*, not
> yet in *visual style* — both render messages through the same AI Elements at
> default styling. The engine/skin split is real and tested; a skin with its own
> visual identity is still to come.

---

## 🎚️ Switches, users and auth

### What the agent can do — server switches

Every capability has an env switch on the server (`packages/server/.env`). All of
them default to the full kit, so an existing server changes nothing.

| Variable | Default | Off means |
|---|---|---|
| `WORKSPACE_SANDBOX` | `true` | No shell (`execute_command`), and so no local browser either: the agent drives the `viewer` browser with its CLI through the shell. The `firecrawl` browser still works. |
| `WORKSPACE_SANDBOX_PROVIDER` | `local` | `vercel` runs the agent's shell in a [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox) MicroVM through `@mastra/vercel`, instead of on the server, for a deployed agent. It authenticates with `VERCEL_OIDC_TOKEN` (set for you on Vercel) or `VERCEL_TOKEN` + `VERCEL_TEAM_ID` + `VERCEL_PROJECT_ID`, starts on the first command and stops after `VERCEL_SANDBOX_TIMEOUT_MS` (default 10 minutes) without one, and bills your Vercel account. Its disk is its own, so the file tools keep working on the server's `WORKSPACE_ROOT` and the agent is told to move files across in a command. The `viewer` browser needs the local shell, so `auto` picks the Firecrawl browser when its key is set. |
| `WORKSPACE_BROWSER` | `true` | No browser of either kind and no Browser panel. Without Firecrawl, no web search either. |
| `BROWSER_PROVIDER` | unset (auto) | Which browser, not an off switch. `viewer`: a local Chrome driven through the sandbox. `firecrawl`: hosted [Firecrawl browser sessions](https://docs.firecrawl.dev/features/browser) through `@mastra/browser-firecrawl`, needing `FIRECRAWL_API_KEY` and no sandbox. Unset: `firecrawl` when the key is set and the sandbox is off, else `viewer` when the sandbox is on, else none. A provider whose needs are missing gives no browser. |
| `SUBAGENT_CODE` · `_RESEARCH` · `_WRITER` · `_REVIEW` · `_DATA` | `true` | That specialist is not offered. Each is also dropped when what it works with is missing: `code` needs the sandbox, `research` Firecrawl or the browser, `data` Dolt. With none left there is no `subagent` tool. |
| `TOOL_GENERATE_IMAGE` | `true` | No `generateImage`. |
| `TOOL_DEMO` | `true` | No `getWeather` demo tool. |
| `TOOL_KNOWLEDGE` | `true` | No Mastra Knowledge: no `knowledge_*` tools on the chat agent or the research specialist, no Studio Knowledge page, no folder sync at boot. See [Knowledge](#-knowledge-the-agents-knowledge-base). |
| `PROMPT_CACHE` | `true` | No Anthropic prompt-cache marks, so every model call pays full price for the tool schemas and instructions it resends. On, Mastra's `AnthropicCacheProcessor` runs last among the agent's input processors (`lib/turn-context.ts`) and places up to four marks: after the system prompt, on the conversation tail, and around Observational Memory's context, so each step of a tool loop reads the one before it. Subagents get it too. Writes cost 1.25x the input price and reads 0.1x; the model caches nothing below its minimum prompt (4096 tokens on Claude Haiku 4.5). Other providers are left alone. `pnpm --filter @mastra-chat-kit/server measure:cache` measures it on a real model. |

One capability is off until you set a key:

| Variable | Default | Set means |
|---|---|---|
| `FIRECRAWL_API_KEY` | unset | Web search through [Firecrawl](https://www.firecrawl.dev): the chat agent and the research subagent get `firecrawl_search` and `firecrawl_scrape` from Firecrawl's hosted MCP server (`FIRECRAWL_MCP_URL`, default `https://mcp.firecrawl.dev/v2/mcp`). It needs no sandbox or browser, so it is the web search for a server with `WORKSPACE_SANDBOX=false`. The composer's Search toggle then points the agent at Firecrawl. Both tools run without an approval card and work in Plan mode. Each search or scrape spends Firecrawl credits. |
| `FIRECRAWL_API_URL`, `FIRECRAWL_BROWSER_TTL`, `FIRECRAWL_BROWSER_IDLE_TTL` | `https://api.firecrawl.dev`, `600`, `300` | For the `firecrawl` browser: the API its sessions are created on, and Firecrawl's caps on each session in seconds (total lifetime, and idle time). Its `browser_*` tools come from the provider. Opening a site (`browser_goto`) and every page action (click, type, …) ask first; looking at the page (snapshot, screenshot, scroll, wait, back) does not, and works in Plan mode, though any of those can start or reopen a billed session with no card. `browser_evaluate` is not offered. Each conversation gets its own session, closed when the run ends and when the server stops. Sessions are billed per browser minute. |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | unset | Slack ([setup guide](docs/slack.md)): the chat agent answers direct messages and mentions, with the same tools and approvals as the web chat. Setting both turns it on, at `/api/agent-controllers/chat-agent-controller/channels/slack/webhook`. Each Slack thread is a conversation of its own, apart from the web chat. Only the person who asked can press Approve or Deny. A new message in the thread withdraws a waiting approval. The question, plan, thread, schedule and image tools are left out, so the agent asks in plain text. The server has to stay on: an approval still waiting at a restart is lost. |
| `SLACK_ALLOWED_USERS` | empty | Who may use it in Slack: member IDs (`U012AB3CD`), separated by commas. Empty lets nobody in. When someone on the list first mentions the agent in an existing thread, Mastra also gives it the thread's latest messages, whoever wrote them. |
| `DEFAULT_TIMEZONE` | `UTC` | The chat agent keeps the current time through Mastra's `TimeSignalProvider`: a `<current-time>` signal in UTC and in the user's zone, updated hourly and appended to the thread. The web client sends the browser's IANA zone with each turn, and the server puts it on the user's message, where the provider reads it. A turn with none (a scheduled run, an old client) uses this zone. Subagents have no memory, so they get today's date as a system message instead. A project adds its own per-turn context to `turnContextSections` in `lib/turn-context.ts`. |

The chat agent's instructions are built from the same switches, so it is never
told about a tool or specialist it does not have. Pair them with the
`<ChatSwitcher>` options below (for example `workbenchTabs` without `terminal` and
`browser`, `webSearch={false}`).

### Fit it into your app, users and auth

`<ChatSwitcher>` takes options for its sizing, workbench tabs, suggestions, greeting, model picker and web-search toggle, and the proxy can sign every request and give each signed-in user their own Session. Both are documented in [`docs/registry.md`](docs/registry.md) → *Fit it into your app* and *Users and auth*.

---

## 🎛️ The engine: Mastra's Agent Controller

Every capability above comes from one place.

> **On the name:** Mastra announced this as the **Agent Harness**. The class you
> import from `@mastra/core` is `AgentController`. They are the same thing — this
> README says `AgentController` wherever it names real code.

| | |
|---|---|
| **Component** | `<ChatSwitcher />` — sidebar │ chat │ workbench |
| **Backend** | `AgentController` → `Session`; commands in, events out |
| **Route** | Mastra's built-in `/api/agent-controller/chat/sessions/:id/*` (scoped per user by `controller-guard.ts`) |
| **Web client** | `useAgentControllerChat` hook over `@mastra/client-js` |
| **Wire format** | `AgentControllerEvent`s → `AgentControllerDisplayState` |

It runs on Mastra's `AgentController` — the session controller Mastra's docs describe as handling *"managing conversation threads, switching between agent modes, persisting state, gating tool execution with approvals, and coordinating subagents."*

**→ [`docs/agent-controller.md`](docs/agent-controller.md)** covers the controller in full, using Mastra's exact vocabulary.

**→ [`docs/demo.md`](docs/demo.md)** is a 3–4 minute live-demo script that runs entirely on AIMock: plan mode, a code subagent, ask_user, image generation, schedules and cited research. It needs no keys and no network.

---

## 🧠 How it works

```
   Browser  ·  AI Elements + useAgentControllerChat  ·  packages/web (Next.js 16, :3000)
        │                                                                │
        ▼                                                                │
   @mastra/client-js → /api/agent-controller/chat/sessions/:id/*  (built-in)            │
        │                                                                │
        ▼                                                                │
   AgentController → Session                                             │
   modes · goals · approvals · subagents · tasks · workspace             │
   · schedules · follow-ups  →  AgentControllerEvents                    │
                      │                                                  │
                      ▼                                                  │
             packages/server  ·  Mastra + Hono (:4111)                  │
                      │                                                  │
                      ▼                                                  │
        LibSQLStore + LibSQLVector  ──  fastembed (local, 384-d)        │
        file: local  ·  libsql:// Turso prod                            │
        memory · threads · observability · semantic recall  ◀───────────┘
```

The controller wraps the `chatAgent`. Storage, threads, observability, and vector recall land in one libSQL database; embeddings run locally via `fastembed` (no embedding API).

---

## 📸 Screenshots

Every image in this README is generated from the running app, not mocked up:

```bash
node packages/web/scripts/screenshot.mjs
```

It drives real AgentController sessions and captures the resulting UI. Read the header comment first — the live captures depend on a **freshly-wiped `packages/server/mastra.db`** and on scenario order, because the AIMock fixtures match on `turnIndex` (assistant messages in the request) and Mastra's semantic recall pulls earlier threads into later ones. The script refuses to write an image whose transcript shows bleed-through from another scenario rather than emitting a misleading one.

---

## 🧪 Testing — AIMock first

Every tier is **AIMock-backed, zero LLM spend** — real provider keys are intentionally absent, so an accidental real call fails loudly instead of billing you.

| Tier | Command | What it covers |
|---|---|---|
| **unit + integration** | `pnpm --filter server test` | Agent + AgentController flows via [AIMock](https://aimock.copilotkit.dev) — a `globalSetup` boots the mock on :4010 |
| **evals** | `pnpm --filter server eval` | `@mastra/evals` scorers (run with `USE_AIMOCK=true`) |
| **component** | `pnpm --filter web test` | AgentController reducer, transport + chat views, element rendering (Vitest + RTL) |
| **e2e** | `pnpm test:e2e` | Chat, Agents and Knowledge pages in a real browser, at computer size and on six phones (Playwright, AIMock-backed) |

`pnpm test` runs the unit/integration + component tiers across both packages. CI runs lint, both test suites, the e2e tests, a production web build, and a `.dockerignore` check on every PR — no secrets, no spend. A separate **Container** workflow builds the real server image whenever anything it's made of changes, and asserts the result carries no secrets or host files and boots to healthy.

> **e2e note:** the Playwright config runs the web as a **production build** (`next build && next start`), not `next dev` — Turbopack's HMR socket breaks React hydration under headless Chromium.

**Phones.** `e2e/phones.spec.ts` runs on Playwright's settings for the iPhone SE, iPhone 17, iPhone 17 Pro Max, Galaxy S24, Galaxy A55 and Pixel 10: screen size, touch and user agent. On each one it sends a message, opens the side menu, starts a group, and opens the Agents and Knowledge pages, all by tap. Nothing may scroll sideways, and no buttons in the chat box may overlap.

```bash
pnpm --filter @mastra-chat-kit/web exec playwright install chromium webkit   # once
pnpm test:e2e                                                                # everything
pnpm --filter @mastra-chat-kit/web test:e2e --project="iPhone 17"            # one phone
pnpm --filter @mastra-chat-kit/web test:e2e --project=chromium               # computer only
```

When a test fails in CI, its screenshot is in the run's `browser-test-failures` artifact.

These are simulated phones. iPhones run on WebKit, the engine Safari is built on, not on Safari itself. The tests don't cover the on-screen keyboard, a phone's own browser bars, or real hardware.

---

## 🧱 Architecture

A two-package pnpm-workspaces monorepo: a Mastra + Hono **server** and a Next.js **web** frontend.

```
packages/
├─ server/                  Mastra + Hono agent server (:4111)
│  └─ src/
│     ├─ lib/env.ts           Zod-validated env — crashes on bad config
│     └─ mastra/
│        ├─ index.ts          Boot: env → AIMock → Mastra; AgentController routes
│        ├─ agents/           chat · code · research · writer · reviewer · data  (spawned as specialists)
│        ├─ lib/
│        │  ├─ agent-controller.ts  AgentController + Session
│        │  ├─ storage.ts       the one database: libSQL, or Postgres with DATABASE_URL
│        │  ├─ memory.ts        shared Memory: vector + fastembed recall
│        │  └─ dolt.ts          optional versioned data, Git-style (mysql2)
│        └─ tools/            agent tools (getWeather, dolt, image, schedules …)
└─ web/                      Next.js 16 App Router + AI Elements (:3000)
   ├─ app/                     chat (/), /monitor, /knowledge + /events, the controller-event → element map
   ├─ components/chat/         full skin: sidebar · workbench (Files/Terminal/Browser/Memory/Schedules) · approvals
   ├─ components/app/          Agents (/monitor) and Knowledge (/knowledge) in the chat's frame
   ├─ components/chat-minimal/ second skin: conversation + composer only
   ├─ components/chat-panel/   third skin: a docked side panel (history, new chat, composer card)
   ├─ components/chat-project/ fourth skin: a main chat that starts work threads
   ├─ components/ai-elements/  vendored AI Elements (you own these files)
   ├─ lib/agent-controller/             the engine — SSE client, reducer, data hooks (UI-free)
   ├─ lib/agent-controller-event-map.ts the 54 events → elements + prompts (drives /events)
   └─ scripts/                 gen-registry.mjs (registry manifest) · screenshot.mjs
```

### Stack

| Layer | Technology |
|---|---|
| Agent framework | [Mastra](https://mastra.ai) — `@mastra/core` (Agent + AgentController + Workspace), `@mastra/memory`, `@mastra/ai-sdk`, `@mastra/evals`, `@mastra/observability`, `@mastra/editor`, `@mastra/mcp`, `@mastra/auth`, `@mastra/loggers` |
| AI SDK | [Vercel AI SDK **v7**](https://ai-sdk.dev) — `ai`, `@ai-sdk/react` (`useChat`) |
| Chat UI | [AI Elements](https://ai-sdk.dev/elements) (vendored, shadcn-style) + [shadcn/ui](https://ui.shadcn.com) — Radix base |
| Models | Any provider — `CHAT_MODEL` is a `provider/model` string resolved by [Mastra's model router](https://mastra.ai/models) (600+ models, 40+ providers). Gateway or direct keys both work. Image generation always uses OpenAI. |
| Storage + vectors | **[libSQL / Turso](https://turso.tech)** — `@mastra/libsql` (`LibSQLStore` + `LibSQLVector`); `file:` local, `libsql://` prod. [Postgres opt-in →](docs/postgres.md) |
| Embeddings | [fastembed](https://github.com/qdrant/fastembed) — local ONNX `bge-small` (384-d), no embedding API |
| Versioned data | [Dolt](https://www.dolthub.com) via `mysql2` (optional — the app boots without it) |
| API server | [Hono](https://hono.dev) (mounted via Mastra) |
| Frontend | [Next.js](https://nextjs.org) 16, [React](https://react.dev) 19, [Tailwind](https://tailwindcss.com) 4 |
| Testing | [Vitest](https://vitest.dev), [Playwright](https://playwright.dev), [AIMock](https://aimock.copilotkit.dev) |
| Linting | [Biome](https://biomejs.dev) |
| Monorepo | pnpm workspaces |

---

## 🗄️ Storage — libSQL / Turso by default

Memory, threads, and the vector index for semantic recall live in **libSQL** (native vector search — no separate vector service, no pgvector). Observability traces use **DuckDB** via a composite store, since Studio's Metrics/Logs need OLAP queries libSQL can't serve.

| Environment | `TURSO_DATABASE_URL` | Needs |
|---|---|---|
| **Local dev** | `file:./mastra.db` (default) | nothing — no server, no Docker |
| **Production** | `libsql://<db>-<org>.turso.io` + `TURSO_AUTH_TOKEN` | a [Turso](https://turso.tech) database |

Prefer Postgres (Supabase / Neon / RDS / your own)? Set **`DATABASE_URL`** and everything above except the DuckDB traces goes there — see **[`docs/postgres.md`](docs/postgres.md)**.

---

## 📚 Knowledge: the agent's knowledge base

The chat agent answers how-to questions from **[Mastra Knowledge](https://mastra.ai/docs/knowledge/overview)** (`@mastra/core/knowledge`, experimental since core 1.82): markdown pages stored in the same libSQL database as memory, in the `org:chat-kit` scope, searched by keyword and by meaning (local fastembed embeddings, no API key).

- **Filled from a folder.** At boot the server copies each markdown file of `KNOWLEDGE_DIR` (default: the sample folder `packages/server/knowledge`) into Knowledge, once, as a page at its path without `.md`. After that the page in the database is the real one: later changes to the file don't reach it, removing the file doesn't remove the page, and a page deleted from Knowledge doesn't come back. The table `chat_kit_copied_files` remembers what was copied. `README.md` files are skipped; a frontmatter `name` / `description` sets the page's. A folder that doesn't exist copies nothing.
- **Test data for a first look.** `KNOWLEDGE_TEST_DATA=true` adds about 45 made-up pages at boot, in the scope `org:test-data`. No agent holds that scope, so test pages never reach an answer. `false` (the default) removes them at the next boot. They are written once, so an edit made to one stays.
- **Page opens are saved.** When the chat, a specialist or a thread reads a page with `knowledge_read`, the server saves which page, which agent, when and in which conversation, in the table `chat_kit_page_opens` of the same database, kept for 90 days. How often and when last each agent read each page is kept for good, one row each, in `chat_kit_page_reads`. A search that opens nothing isn't saved, and several reads of a page in one run count once. Deleting a page removes its opens. Runs started in Studio or through `/api/agents/*` have no chat session and aren't saved. Code: `packages/server/src/mastra/lib/page-opens.ts`.
- **Map data.** `GET /agent-controller/knowledge/map` returns the topics and agents, counted, over every page the signed-in user may read. A map under 150 KB (about 400 pages) comes with all its pages and links; for a larger one, `/agent-controller/knowledge/pages` (with `offset` and `limit`, at most 200) returns the pages read most, and `?topic=`, `?agent=` or `?group=` (a topic: the agents that read it most) those of a topic, an agent or a group, with their counts. With `?agent=`, `&with=` leaves the pages a second agent has read too, and `&order=latest` puts the ones read last first. `?look=` leaves pages changed since an agent read them (`behind`), read by three or more (`shared`), by one (`one`) or by nobody (`nobody`); every answer counts all four. `/agent-controller/knowledge/table` counts the pages of each topic that each agent in `?columns=` has read, or each of the `?groups=` largest groups. `/agent-controller/knowledge/pages/:id` returns one page's details, and `/agent-controller/knowledge/feed` sends the map live (Server-Sent Events). While someone has the map open, the server keeps their map in memory without the pages' texts, and a change reads only the changed page again. A top page with pages under it is a topic. Opens of a shared page count every user's; conversations are named only to the user they belong to. In React, `useKnowledgeMap()` (`packages/web/lib/agent-controller/use-knowledge-map.ts`) keeps the map up to date. Code: `packages/server/src/mastra/lib/knowledge-map.ts` and `knowledge-index.ts`.
- **Knowledge map** ([picture](docs/knowledge-map.png), [with 1,000 pages](docs/knowledge-map-large.png), [two agents](docs/knowledge-map-pair.png), [table](docs/knowledge-map-table.png)). `/knowledge` opens in the chat's own frame, with the same sidebar, and shows every agent and what it reads on one map. The agents stand around it with their live status, and each page sits nearest the agents that read it most. A page is a pie of its readers, each share in the color of that agent's face; a bigger page is read more often. Pages nobody reads lie along the bottom. A dot marks a page that changed since one of its agents read it, and a dotted line runs to the page an agent has open. Point at an agent to leave only its shares in color, or pick it to keep that. Around the map no two agents share a shape or a color. The map draws at most 12 agents and 40 pages (8 and 28 in a window under 1360 by 780, where a card lies over the map; 6 and 20 on a phone). With more pages it shows topics, as rings with their number of pages; opening one shows its most read pages, and "more pages" lists all of them. With more agents it shows groups by the topic they read most; opening one shows its agents. A picked agent has a card, with the number of pages beside each heading, six of them by name and **See all** for the rest: what changed since it read it, the agents it shares pages with, and what only it reads. Choosing one of those agents leaves exactly the pages both have read, and **See when it read them** draws the agent's pages in rings from the last 24 hours outwards. Four buttons above the map leave the pages changed since read, shared by three or more agents, read by one, or read by nobody, each with its number. **Table** shows the same pages as a table of topics and agents, or groups. Escape goes back one step. The agents also stand in a row above the map, where a box finds any of them by name, and the search box finds every page. Selecting a page opens it as a card with who reads it and how often, its text, notes, linked pages, mentions, and each change with who made it and the conversation it was made in. A person can change the text where they read it, move the page to another topic, add a note or delete it, as far as Knowledge's access rules let them. Linked pages keep their links and link codes are never shown. If the page changed meanwhile, both versions are shown with the words that differ marked, and nothing is saved until the person picks one. The Filter button picks pages by writer and by recent use. The search box lights up the pages with every word in their name, text or notes. Up to eight pages that are only near in meaning are listed apart, under **Might be related**. The agents' own search and the Knowledge tab blend the two. Code: `packages/web/components/knowledge/`, with what is drawn in `packages/web/lib/agent-controller/knowledge-view.ts` where in `knowledge-layout.ts` and `knowledge-rings.ts`, and what is counted for the filters and the table in `knowledge-compare.ts` beside it.
- **Searched and cited.** The chat agent gets `knowledge_search`, `knowledge_read` and `knowledge_list` (the `read` category: one approval card, or **Always allow read tools**), and the UI renders each search as **Sources** with inline citations. The research specialist gets the read tools only.
- **Written with approval.** Asked to remember something, the agent adds a note (`knowledge_note`, the `edit` category) or a page (`knowledge_page`, which can also delete, so it asks every time). `knowledge_pin` puts a page in the agent's context every turn, and also asks every time. A user's own facts go in their `resource:` scope.
- **Browsed in Studio.** The Knowledge page shows the tree, the graph and search (`KNOWLEDGE_ROUTES`).
- **Re-embedding after an upgrade.** `@mastra/core` 1.90 made semantic search check page revisions, so vectors written by an older core are ignored and search falls back to keywords. On a database that already held Knowledge before that, stop the server and run `pnpm --filter @mastra-chat-kit/server knowledge:reembed` once. A fresh database doesn't need it.
- **Reused elsewhere.** `packages/server/src/mastra/lib/knowledge.ts` is env-free: `createChatKnowledge`, a `NoteSource` interface with `folderSource`, and `copyNotes`. Another project copies it and either copies in the same folder or points its own Knowledge at the same database and holds `org:chat-kit`. A Notion or GitHub importer is another `NoteSource`.

Knowledge's API is alpha: `@mastra/core` is pinned exactly, so re-test it on every bump.

---

## 🕰️ Optional: versioned data (Dolt)

Separate from the app's own storage, the kit ships an **optional** integration with **[Dolt](https://www.dolthub.com)** — a SQL database that versions data the way Git versions code. It speaks the MySQL wire protocol, so it's a normal `mysql2` connection; the only special part is that every write ends in a `DOLT_COMMIT`.

It's **data-agnostic** — point it at whatever you'd want a history for:

| You put here… | …and versioning buys you |
|---|---|
| A **product catalog / price list** an agent edits | Undo a bad bulk change with one revert; `diff` exactly which rows moved |
| **Customer / CRM records** the agent updates | A full audit trail — who changed what, when — with author attribution |
| A **knowledge base / FAQ** the agent curates | Review its edits as a diff on a branch, merge only what you approve |
| **App config / feature flags** | Time-travel back to a known-good state after a regression |
| **Labeled datasets / eval results** | A branch per experiment, compared side by side |

Why version it: it gives an agent an **auditable, reversible database**. When an agent mutates data you don't just get the new value — you get a commit you can diff, view history on, time-travel to, branch, and roll back. That enables **"branch-per-agent → human merges"**: the agent proposes changes on its own branch, a human reviews the diff and merges. The agent never knows it's a versioned DB — it just calls the `doltQuery` / `doltWrite` tools.

**Off by default.** With no `DOLT_HOST` / `DOLT_PORT` set, the tools and boot-time bootstrap don't activate and the app runs entirely on libSQL.

---

## 🔭 Inspect & tune the agents (Mastra Studio)

The server runs on [Mastra](https://mastra.ai), so you can open it in **Mastra Studio** — a browser dashboard for the agents without the web app.

```bash
pnpm --filter @mastra-chat-kit/server dev    # server + Studio → http://localhost:4111
```

- 💬 **Chat** with the agents directly (uses your configured `CHAT_MODEL`)
- ✏️ **Edit & version** system prompts (draft/publish) via `@mastra/editor`
- 🧰 **Tools** — browse every tool the agent can call and invoke it by hand
- 🧠 **Memory & threads** — working memory + every conversation, persisted to libSQL
- 🧬 **Observational memory** — the durable, cross-chat facts the background Observer distills
- 📚 **Knowledge** — the tree, graph and search over the knowledge pages
- 🔭 **Traces** — per-run agent / tool / LLM spans
- ✅ **Scorers** — score runs against the eval datasets

---

## ☁️ Deployment

`mastra build` compiles the server into a self-contained Node app (`.mastra/output`) that runs on any Node/Bun/Deno host; `packages/server/Dockerfile` wraps it. The web app is a plain Next.js deploy. What decides the target is the agent's **workspace**: as shipped it uses **local** backends — `LocalFilesystem` + `LocalSandbox` (a real shell) + a Playwright browser — which want a persistent disk and a long-running process.

**Always-on Node host / container — recommended, minimal changes.**
Railway · Render · Fly.io · a VPS (Docker/Coolify) · AWS EC2 · DigitalOcean · Azure App Service. Point the build at `packages/server/Dockerfile`, set `TURSO_DATABASE_URL` + your keys.
- ✅ Server, memory/threads/vectors, the **filesystem + shell workspace**, **DuckDB traces**, and the **headless browser** all work with **no app-code changes**. The `Dockerfile` provisions Chromium — verified by launching it inside the built image as the non-root user.

**Serverless / edge — a real port, not drop-in.**
Vercel · Netlify · Cloudflare, via Mastra's deployers (added as `deployer:` on the Mastra instance — a code change). Serverless has no persistent disk or long-running process, so the **local workspace + browser + DuckDB don't run there**. Chat + memory + the model gateway work on the edge out of the box; to keep the **workspace**, swap its local backends for cloud ones in `workspace.ts` (`E2BSandbox` / `VercelSandbox` / `RailwaySandbox`, `S3Filesystem` / `GCSFilesystem`, a non-DuckDB observability store, Turso storage).

**Mastra Cloud — managed.**
`mastra auth`, then `mastra deploy --org <id> --project <name>` — gateway auto-seeded, managed libSQL provisioned. Deploy the Next.js web separately.

**Cap request bodies at the reverse proxy.** On the internet, put a proxy that limits the request body size in front of both servers a message passes through: the Next.js web app (its `/api/mastra/...` proxy reads the whole body before forwarding it) and the Mastra server. 28 MiB covers the largest message the chat accepts (4 attachments of 5 MB, base64-encoded: 29,010,604 bytes). Mastra's own context middleware reads the whole body into memory before any route check runs, so the server's checks do not protect the process. Use nginx `client_max_body_size 28m;`, Caddy `request_body { max_size 28MiB }` (Caddy's `MB` is 1,000,000 bytes, too small), or the equivalent on your host.

**Building the image yourself.** The build context is the **repo root**, not `packages/server` — the image installs from the workspace `pnpm-lock.yaml` so it can't drift onto versions dev and CI never used:

```bash
docker build -f packages/server/Dockerfile -t mastra-chat-kit-server .
pnpm verify:image mastra-chat-kit-server   # asserts the image is clean and boots
```

Because the context is the repo root, every nested rule in `.dockerignore` needs a `**/` prefix. **Docker is not gitignore** — it matches with Go `filepath.Match`, so a bare `.env` or `node_modules` covers only the context root. Getting that wrong once baked `packages/server/.env` into an image layer and copied the host's `node_modules` over the container's own install. `pnpm check:dockerignore` catches a rule regression in milliseconds; the `Container` workflow builds the real image whenever anything it's made of changes, and asserts the result contains no secrets, no host files, and actually serves.

---

## ❓ FAQ

<details>
<summary><b>Does installing the registry give me the agent too?</b></summary>

Not the *registry* — but this *repo* has one, and that's the distinction worth getting straight.

**Cloning the repo** gives you the whole environment, agents included: `packages/server` is a working Mastra server with six agents, the workspace sandbox, and the full route contract registered. That's the "ready-to-run" path, and it's what [Getting started](#-getting-started) sets up.

**The registry** is the other path — it's **frontend-only** by design: chat components, the transport/controller client, and same-origin Next route handlers that proxy to a Mastra server at `MASTRA_SERVER_URL`. No agent code ships with it, because a project installing the engine already has its own agents. You bring a Mastra server that speaks the contract; `packages/server` is the reference implementation. A stock `mastra dev` server won't match, since it serves Mastra's own `/api/agents/*` shape instead. The full 17-endpoint contract is in [`docs/registry.md`](docs/registry.md).
</details>

<details>
<summary><b>Do I have to use Radix? Why can't I use Base UI?</b></summary>

Radix is required, but not because of this kit's own code — our components import zero Radix packages and the shadcn CLI happily rewrites `asChild` to Base UI's `render` on install. The blocker is the **upstream Vercel AI Elements** this kit depends on: they're authored against Radix and don't survive that transform, producing 14 type errors on a Base UI project.

Supporting both bases and tracking upstream are mutually exclusive. We track upstream.
</details>

<details>
<summary><b>Can I run it without spending anything on a model?</b></summary>

Yes — that's the default posture for tests and it works for dev too. Every test tier runs against [AIMock](https://aimock.copilotkit.dev) fixtures, and `dev:mock` boots the same mock for interactive use. See the AIMock note under [Getting started](#-getting-started) for the two gotchas.
</details>

<details>
<summary><b>Can I use a different chat UI?</b></summary>

Yes. The engine (`chat-engine`) is UI-free — it owns the SSE transport, the transcript reducer, and every `/api/*` call, and imports nothing but React. A skin is rendering over one hook, so `chat`, `chat-minimal` and `chat-panel` all drive the same session and none depends on another. Colors and fonts need no work at all: the registry ships no `cssVars`, so any skin inherits your project's shadcn theme. See [`docs/registry.md`](docs/registry.md) for how to author one.
</details>

<details>
<summary><b>Do I need Docker, Postgres, or a vector service?</b></summary>

None of them. Storage, threads, observability, and vector search all run on libSQL — a local `file:` database in dev. Embeddings run locally via `fastembed`, so there's no embedding API either. Postgres is one setting away ([`docs/postgres.md`](docs/postgres.md)), and Dolt is optional and off by default.
</details>

---

## 🤝 Contributing

Issues and PRs welcome. Two things worth knowing before you start:

- **This repo tracks work in [beads](https://github.com/gastownhall/beads)**, not GitHub issues. `bd ready` shows what's actionable; `bd show <id>` has the design notes. See [`CLAUDE.md`](CLAUDE.md).
- **Don't hand-edit `registry.json`.** It's generated: `pnpm --filter @mastra-chat-kit/web build:registry` parses the real imports of the shipped files, and a validation gate fails the build if a shipped file imports a module or fetches an `/api/*` route that no registry item ships. Edit `scripts/gen-registry.mjs` instead.

Before opening a PR, run what CI runs:

```bash
pnpm lint && pnpm check:dockerignore && pnpm test && pnpm --filter @mastra-chat-kit/web build
```

If you touched the `Dockerfile` or `.dockerignore`, also build and inspect the image — the **Container** workflow will do it on the PR, but it takes ~15 minutes to tell you:

```bash
docker build -f packages/server/Dockerfile -t mastra-chat-kit-server:ci .
pnpm verify:image mastra-chat-kit-server:ci
```

### Working against AIMock

**`USE_AIMOCK=true` has to be in `.env` — a shell variable won't take.** The server loads `packages/server/.env` *over* the process environment, so `USE_AIMOCK=true pnpm dev` silently runs against the real provider. (Same trap for `LOG_LEVEL`.) That single setting is all you need: `configureAIMock()` points every provider base URL at the mock and defaults the API keys to `mock`, so you don't add a key and you don't change `CHAT_MODEL` — verified with `openai/gpt-4.1-mini` and no `OPENAI_API_KEY` present at all.

The fixtures match on `turnIndex` (assistant messages in the request), and Mastra's semantic recall pulls earlier threads into later ones, so anything turn-sensitive wants a freshly-wiped `packages/server/mastra.db`.

---

## 🗺️ Roadmap

- 🎨 **A visually distinct skin.** `chat` and `chat-minimal` differ in layout but still render messages through the same elements at default styling, so they look alike. The engine/skin split is done and tested; a skin with its own visual identity is the part that isn't.
- 🧩 **Upstream the AI Elements patches.** Submitted to `vercel/ai-elements` and open at time of writing: [#456](https://github.com/vercel/ai-elements/pull/456) (agent) and [#457](https://github.com/vercel/ai-elements/pull/457) (code-block SSR), plus [#458](https://github.com/vercel/ai-elements/issues/458) and [#459](https://github.com/vercel/ai-elements/issues/459) for the two that change public types. Once merged we drop the local copies and depend entirely on upstream.

**Recently shipped:** the registry builds and installs from a local build (the Vercel deployment that hosted it was removed 2026-08-01 — see [Install](#install)) · an install smoke test builds a throwaway consumer project from the registry · the chat engine is UI-free, so skins are swappable · the server image builds from the workspace lockfile and CI proves it ships no secrets.

---

## 📚 Docs & references

**Mastra**
- [Get started](https://mastra.ai/docs) · [Agent reference](https://mastra.ai/reference/agents/agent)
- **[Model Router](https://mastra.ai/models)** — 600+ models across 40+ providers via one `provider/model` string · **[Environment variables](https://mastra.ai/models/environment-variables)** — which key each provider needs
- **[Agent Controller / AgentController](https://mastra.ai/reference/agent-controller/agent-controller-class)** — the session controller this kit runs on · [announcement](https://mastra.ai/blog/announcing-agent-harness)
- [Memory](https://mastra.ai/docs/memory/overview) · [Signals](https://mastra.ai/docs/agents/signals) — goals, task tracking, and observational memory all ride on the signal system

**Vercel AI SDK**
- [AI SDK](https://ai-sdk.dev) — the streaming layer · [AI Elements](https://ai-sdk.dev/elements) — the UI components this kit wires up

**This repo**
- [`docs/registry.md`](docs/registry.md) — what ships, the install prerequisites, the server contract
- [`docs/agent-controller-events.md`](docs/agent-controller-events.md) — every controller event → the element it drives (also live at **`/events`**)
- [`docs/coverage.md`](docs/coverage.md) · [`docs/agent-controller.md`](docs/agent-controller.md) · [`docs/ai-elements.md`](docs/ai-elements.md) · [`docs/postgres.md`](docs/postgres.md) · [`docs/slack.md`](docs/slack.md)

---

## 🙏 Acknowledgments

- **[Mastra](https://mastra.ai/)** — the agent framework: agents, AgentController, memory, evals, observability.
- **[Vercel](https://vercel.com/)** — the [AI SDK](https://ai-sdk.dev) and [AI Elements](https://ai-sdk.dev/elements) this chat layer is built from.
- **[Turso](https://turso.tech/)** — libSQL, the zero-friction storage + vector backend.
- **[Hono](https://hono.dev/)**, **[Next.js](https://nextjs.org/)**, and **[shadcn/ui](https://ui.shadcn.com/)** — server, frontend, and components.

---

## 📜 License

**[MIT](LICENSE).** © 2026 Otaku Solutions. Part of the Mastra kit lineage (sibling to `mastra-base` / `mastra-base-turso`). Questions: **hello@otakusolutions.io**.
