import type { ProcessInputStepArgs, Processor } from '@mastra/core/processors';
import { FORKED_RUN_TOOLS } from './tool-categories';

/**
 * # Which tools a forked subagent run is offered
 *
 * An input processor on the chat agent. The AgentController runs a forked subagent as the
 * chat agent itself, with `requireToolApproval: false` and no allowlist, so every tool it
 * is offered would run without an approval card. `processInputStep` limits it to
 * FORKED_RUN_TOOLS (Mastra's per-step `activeTools`): nothing that edits, runs commands,
 * deletes or acts on a web page. A forked run is detected from its memory thread, which
 * the controller creates with `metadata.forkedSubagent: true` (`cloneThreadForFork`).
 *
 * It used to re-apply Plan mode's allowlist to a run resumed after an approval too. Mastra
 * fixed that itself (mastra-ai/mastra#27864 and #27911, Oct 2026), and
 * tests/integration/plan-mode.test.ts checks the resumed step's tools without this.
 *
 * Outside the controller (Studio, the REST/A2A/MCP routes) there is no `controller`
 * context, and it does nothing.
 */
export class ToolScopeProcessor implements Processor<'tool-scope'> {
  readonly id = 'tool-scope';
  readonly description = 'Limits a forked subagent run to tools that need no approval.';

  constructor(private readonly forkedTools: readonly string[] = FORKED_RUN_TOOLS) {}

  processInputStep({ requestContext, tools, activeTools }: ProcessInputStepArgs) {
    if (!requestContext?.get('controller')) return {};
    const memory = requestContext?.get('MastraMemory') as
      | { thread?: { metadata?: Record<string, unknown> } }
      | undefined;
    if (memory?.thread?.metadata?.forkedSubagent !== true) return {};
    const allowed = activeTools ?? Object.keys(tools ?? {});
    return { activeTools: allowed.filter((name) => this.forkedTools.includes(name)) };
  }
}

/** The chat agent's tool scope (lib/agent-controller.ts). */
export const toolScopeProcessor = new ToolScopeProcessor();
