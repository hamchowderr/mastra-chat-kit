import type { AgentStatusTracker } from '../lib/agent-status';
// The dependency contract for the AgentController route modules.
//
// WHY THIS EXISTS. The routes are the portable half of this server — the HTTP
// contract the web chat layer speaks. Everything else (which agents exist, which
// storage backs them, whether Dolt is wired up) is *this repo's* reference
// implementation and has no business being forced on a consumer.
//
// Measured before this seam existed: the three route modules transitively pulled
// in 2283 lines across 20 files — all six agents, the tools, memory, processors,
// Dolt and env — because they imported `lib/agent-controller` directly. Shipping
// that closure would have been "clone the repo" wearing a registry costume.
//
// So the routes now take what they need instead of importing it. `index.ts`
// supplies this repo's implementation; a consumer supplies their own, against
// their own AgentController, in their own Mastra project. One code path either
// way — the reference server is just the first caller.

import type { AgentController, Session } from '@mastra/core/agent-controller';
import type { Knowledge } from '@mastra/core/knowledge';

/** A file or directory in the workspace tree the Files panel renders. */
export type WorkspaceNode = {
  name: string;
  path: string;
  type: 'file' | 'dir';
  children?: WorkspaceNode[];
};

/** What `/browser/screencast` drives. Structural, so any viewer that satisfies
 *  it works — this deliberately does not name @mastra/browser-viewer. */
// Method shorthand (not property-with-arrow) on purpose: it makes parameter
// checking bivariant, so a concrete viewer whose signatures are narrower than
// this — @mastra/browser-viewer types `format` as 'jpeg' | 'png' — still satisfies
// the contract without a cast.
export type ScreencastBrowser = {
  /**
   * The provider id (`MastraBrowser.provider`, e.g. 'firecrawl/browser-sandbox'). The
   * route echoes it on an error, so the panel can word the error for that provider.
   */
  readonly provider?: string;
  isBrowserRunning(): boolean;
  launch(): Promise<unknown>;
  ensureReady(): Promise<unknown>;
  startScreencast(opts: {
    format: 'jpeg' | 'png';
    quality: number;
    maxWidth: number;
    maxHeight: number;
  }): Promise<{
    // biome-ignore lint/suspicious/noExplicitAny: heterogeneous frame/url/error/stop payloads
    on(event: string, cb: (arg: any) => void): unknown;
    stop(): Promise<unknown>;
  }>;
};

/** One hit from the message vector index, as `/threads/search` reads it. */
export type SearchHit = {
  metadata?: Record<string, unknown>;
  score?: number;
};

export type ChatServerDeps = {
  /**
   * The live AgentController Session a route drives. `resourceId` is the signed-in user
   * when the server runs with auth (routes/resource.ts); undefined means the one shared
   * user, which is the default.
   */
  getSession: (resourceId?: string) => Promise<Session>;
  /** The controller behind that session — goals and observational memory. */
  getAgentController: () => Promise<AgentController>;

  /** Agent id used for `mastra.schedules.list` and the memory lookup in PATCH. */
  agentId: string;

  workspace: {
    /** Absolute root, echoed to the Files panel. */
    root: string;
    readTree: () => Promise<WorkspaceNode[]>;
    readFile: (relPath: string) => Promise<unknown | null>;
  };

  /** Generated-image byte store (`/images/:id`). */
  getImage: (id: string) => unknown | undefined;

  /**
   * Live browser for `/browser/screencast`, for one user (the resource id; undefined is
   * the shared user). A browser shared by every user can ignore it.
   */
  getBrowser: (resourceId?: string) => Promise<ScreencastBrowser>;

  /**
   * Semantic thread search. OPTIONAL — omit it and `/threads/search` answers
   * `{ threads: [] }` rather than 500ing, so a consumer without a vector index
   * still gets a working sidebar.
   */
  search?: {
    /** Embed the query. Local (fastembed) here; a consumer may use anything. */
    embed: (query: string) => Promise<number[]>;
    /** Query the message vector index for one resource (undefined = the shared user). */
    query: (embedding: number[], topK: number, resourceId?: string) => Promise<SearchHit[]>;
  };

  /**
   * OPTIONAL — Knowledge search for the workbench (`/agent-controller/knowledge/search`).
   * `orgScope` is the shared scope every run holds; each user also reads their own
   * `resource:<id>` scope. Omit it and the route isn't registered.
   */
  knowledge?: {
    instance: Pick<Knowledge, 'readScopeFor' | 'searchPages' | 'getStorage'>;
    orgScope: string;
    /** The one shared user's resource id, for a request without a signed-in user. */
    defaultResourceId: string;
  };

  /**
   * Model ids the composer may switch to (controller-guard.ts checks `POST .../model`). An
   * unknown id falls back to the agent's own configured model rather than
   * erroring.
   */
  modelAllowlist: ReadonlySet<string>;

  /**
   * OPTIONAL — work threads (lib/work-threads.ts). The Session a work thread runs on, for
   * one user (the resource id; undefined is the shared user), or undefined when the thread
   * is not a work thread. With it, `/stream`, `/approve` and `/answer` reach a work
   * thread's own Session when the body names that thread, and `/threads/:id/pending`
   * reports what it waits on. Omit it and every thread runs on the user's Session.
   */
  getThreadSession?: (threadId: string, resourceId?: string) => Promise<Session | undefined>;
  /**
   * The specialists a work thread can run as, with their modes (work threads' `agents`), so a
   * group thread's view knows which mode each member speaks in.
   */
  threadAgents?: ReadonlyArray<{ id: string; name: string; modeId: string }>;
  /**
   * OPTIONAL — starts a group thread the person set up themselves (work threads'
   * `startGroup`), for `POST /agent-controller/threads/group`. Omit it and the route isn't
   * registered. It throws, with a message for the person, on a member list it refuses.
   */
  startGroup?: (opts: {
    resourceId: string;
    parentThreadId: string;
    memberIds: string[];
    text: string;
  }) => Promise<{ threadId: string; title: string; status: string }>;

  /**
   * OPTIONAL — the agent monitor feed (`/agent-controller/monitor`): one status record per
   * thread (lib/agent-status.ts) and the controller's active runs. Omit it and the route
   * isn't registered.
   */
  monitor?: {
    getTracker: () => Promise<Pick<AgentStatusTracker, 'list' | 'onChange'> | undefined>;
    /** The one shared user's resource id, for a request without a signed-in user. */
    defaultResourceId: string;
    /** The system commands run on, so the monitor can show its logo. */
    commandSystem?: 'windows' | 'macos' | 'linux';
    /** Heartbeat interval for the feed; 15 s by default. */
    heartbeatMs?: number;
  };

  /**
   * OPTIONAL — each agent's saved seat (lib/agent-seats.ts), which the web app turns into a
   * shape and a color. Omit it and the route isn't registered: an agent that isn't one of the
   * kit's then gets a look from its id, which another agent can share.
   */
  agentSeats?: () => Promise<Record<string, number>>;

  /**
   * What an approval card should show beside the tool's arguments: a preview of what the
   * call would change (a dry run, the record as it is now). OPTIONAL — omit it, or return
   * undefined for a tool, and the card shows the arguments alone. Whatever it returns is
   * sent to the browser as the `tool_approval_required` event's `preview` (so it must be
   * JSON) for the host's card renderer (`approvalViews` on the chat skins). It must not
   * change anything; it runs before she decides.
   */
  approvalPreview?: (call: {
    toolName: string;
    args: unknown;
    resourceId?: string;
  }) => Promise<unknown>;
};
