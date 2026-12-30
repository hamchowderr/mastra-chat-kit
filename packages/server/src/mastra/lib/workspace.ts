/**
 * # Shared Workspace (filesystem + sandbox + browser)
 *
 * ONE workspace instance for the whole server, used by BOTH:
 *   - the chat Agent (`chatAgent.workspace`) — so Mastra Studio surfaces the workspace
 *     + its tools on the registered agent, matching the official template-agent-harness
 *     (698.31), and
 *   - the AgentController (`createChatAgentController`) — the session that drives our
 *     custom UI.
 *
 * Sharing ONE instance (rather than constructing one per surface) is what "no double
 * provision" means: the filesystem/sandbox/browser initialize once, and the browser it
 * carries is the SAME Chrome the `/browser/screencast` route streams.
 *
 * The per-tool approval policy (698.21) lives here so both surfaces inherit it: write/
 * edit require a prior read of the file (`requireReadBeforeWrite`), delete requires
 * explicit approval (`requireApproval`). NOTE: under the AgentController every tool is
 * ALSO gated by the controller's global approval (HITL) — these declarative controls are
 * what protects a workspace used OUTSIDE the controller (e.g. Studio), and encode intent.
 *
 * This module deliberately imports neither the agent nor the controller, so both can import
 * it without a cycle.
 */

import path from 'node:path';
import { BrowserViewer } from '@mastra/browser-viewer';
import type { MastraBrowser } from '@mastra/core/browser';
import {
  LocalFilesystem,
  LocalSandbox,
  WORKSPACE_TOOLS,
  Workspace,
  type WorkspaceSandbox,
} from '@mastra/core/workspace';
import { VercelSandbox } from '@mastra/vercel';
import { env } from '../../lib/env';
import { type ChatFeatures, features as defaultFeatures, type SandboxProvider } from './features';

// Absolute root for the agent's workspace (filesystem + sandbox share it). Under
// `mastra dev` the cwd shifts, so resolve a relative WORKSPACE_ROOT once here.
// Exported so the /workspace/* routes can read the same folder the agent works in.
export const WORKSPACE_ROOT = path.isAbsolute(env.WORKSPACE_ROOT)
  ? env.WORKSPACE_ROOT
  : path.resolve(process.cwd(), env.WORKSPACE_ROOT);

/**
 * Build the workspace's browser: a `BrowserViewer` (a `MastraBrowser`) that owns a
 * Playwright-driven Chrome and injects its CDP URL into the CLI the agent shells out to
 * (`agent-browser` by default), so shell-driven and native browser tools drive the SAME
 * window. Construction is cheap — Chrome launches lazily on first use, so this stays off
 * the boot/AIMock/test path until a browser tool actually fires.
 */
export function createBrowser(): BrowserViewer {
  return new BrowserViewer({
    cli: env.BROWSER_CLI,
    headless: env.BROWSER_HEADLESS,
    ...(env.BROWSER_EXECUTABLE_PATH ? { executablePath: env.BROWSER_EXECUTABLE_PATH } : {}),
  });
}

let browserSingleton: BrowserViewer | null = null;
/** The process-wide browser the live workspace uses (exposed for the screencast route). */
export function getChatBrowserInstance(): BrowserViewer {
  if (!browserSingleton) {
    browserSingleton = createBrowser();
  }
  return browserSingleton;
}

/**
 * The kit's workspace: filesystem + sandbox rooted at one folder, with its safety
 * policy. The ONE place that policy lives, so tests that pass a temp `root`
 * exercise the same rules the live app runs with.
 *
 * `features` (lib/features.ts) decides what it carries: the filesystem always, and the
 * sandbox and browser each behind their own switch. Plan mode writes its plan file here
 * with the write_file tool (Mastra's submit_plan takes that file's path).
 */
export function createChatWorkspace({
  root = WORKSPACE_ROOT,
  browser,
  features = defaultFeatures,
}: {
  root?: string;
  browser?: MastraBrowser;
  features?: ChatFeatures;
} = {}): Workspace {
  return new Workspace({
    id: 'chat-workspace',
    filesystem: new LocalFilesystem({ basePath: root }),
    ...(features.sandbox ? { sandbox: createSandbox(features.sandboxProvider, root) } : {}),
    // Only the viewer goes in the workspace; the Firecrawl browser sits on the controller.
    ...(browser && features.browser === 'viewer' ? { browser } : {}),
    // Per-tool safety policy (698.21). requireReadBeforeWrite forces the agent to read
    // a file before overwriting/editing it; delete always needs explicit approval.
    tools: {
      [WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE]: { requireReadBeforeWrite: true },
      [WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE]: { requireReadBeforeWrite: true },
      [WORKSPACE_TOOLS.FILESYSTEM.DELETE]: { requireApproval: true },
    },
  });
}

/**
 * The shell: `LocalSandbox` in `root` on this server, or a Vercel Sandbox MicroVM
 * (`@mastra/vercel`, which wraps `@vercel/sandbox`). Vercel's starts on the first command
 * and stops after VERCEL_SANDBOX_TIMEOUT_MS without one. Its disk is its own: the file
 * tools still work on `root` here, so its instructions say how to move a file across.
 */
export function createSandbox(provider: SandboxProvider, root: string): WorkspaceSandbox {
  if (provider === 'local') return new LocalSandbox({ workingDirectory: root });
  return new VercelSandbox({
    timeout: env.VERCEL_SANDBOX_TIMEOUT_MS,
    // The SDK reads VERCEL_OIDC_TOKEN itself; the token trio goes together.
    ...(env.VERCEL_TOKEN
      ? {
          token: env.VERCEL_TOKEN,
          ...(env.VERCEL_TEAM_ID ? { teamId: env.VERCEL_TEAM_ID } : {}),
          ...(env.VERCEL_PROJECT_ID ? { projectId: env.VERCEL_PROJECT_ID } : {}),
        }
      : {}),
    instructions: ({ defaultInstructions }) => `${defaultInstructions}\n${VERCEL_SANDBOX_FILES}`,
  });
}

/**
 * The system the agent's commands run on, for the agent monitor's command logo: a Vercel
 * Sandbox is Linux, the local sandbox is this server. Undefined when neither is known.
 */
export function commandSystem(
  provider: SandboxProvider = defaultFeatures.sandboxProvider,
  platform: NodeJS.Platform = process.platform,
): 'windows' | 'macos' | 'linux' | undefined {
  if (provider === 'vercel') return 'linux';
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  return platform === 'linux' ? 'linux' : undefined;
}

/** What the agent needs to know when its shell is not on the server its file tools use. */
export const VERCEL_SANDBOX_FILES =
  "Commands run in a remote sandbox with its own disk. Files you read or write with the file tools are on the server, not in the sandbox: to use one in a command, write it inside the sandbox first (for example with a heredoc), and to keep a command's output, read it and save it with the file tools.";

let workspaceSingleton: Workspace | null = null;
/**
 * The process-wide shared workspace. Lazily constructed; the browser launches lazily on
 * first use, so importing this stays cheap. Tests don't call this: they pass
 * `createChatWorkspace({ root })` a temp folder, and the chat agent's own workspace is
 * off under NODE_ENV=test, so runs stay hermetic.
 */
export function getChatWorkspace(): Workspace {
  if (!workspaceSingleton) {
    workspaceSingleton = createChatWorkspace(
      defaultFeatures.browser === 'viewer' ? { browser: getChatBrowserInstance() } : {},
    );
  }
  return workspaceSingleton;
}
