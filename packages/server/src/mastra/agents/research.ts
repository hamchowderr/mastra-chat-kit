import type { AgentControllerSubagent } from '@mastra/core/agent-controller';
import { env } from '../../lib/env';
import { chatKnowledge } from '../lib/chat-knowledge';
import { type ChatFeatures, FULL_FEATURES } from '../lib/features';
import { FIRECRAWL_TOOLS } from '../lib/firecrawl';
import { READ_ONLY_TOOLS } from '../lib/knowledge';

/**
 * # Research Subagent (mastra-chat-kit)
 *
 * A research **specialist** the controller agent delegates to via the built-in `subagent`
 * tool (`agentType: 'research'`). Like the code specialist it runs `forked: false` — a
 * fresh agent built from THIS definition (its own instructions / model / tools), not a
 * clone of the parent.
 *
 * How it reads the live web follows the features (resolveFeatures only offers it when
 * one of these is on):
 * - Firecrawl: firecrawl_search + firecrawl_scrape, taken from the controller's tools via
 *   `allowedControllerTools` (lib/firecrawl.ts). Needs no sandbox or browser.
 * - otherwise the browser, which it inherits from the controller workspace and drives
 *   through the sandbox.
 * The Firecrawl browser (BROWSER_PROVIDER=firecrawl) is not given to it. Mastra runs
 * subagent tools with no approval gate, so it would click and type unasked; that provider
 * needs the Firecrawl key, so research always has firecrawl_scrape to read pages.
 * With Knowledge on it also gets Knowledge's read tools (knowledge_search, knowledge_read,
 * knowledge_list, knowledge_activity) and their instructions, never the write tools: Mastra runs subagent
 * tools with no approval gate. They act with the parent run's org scope, which Core
 * passes down to nested runs on the request context. A non-forked subagent can't see the
 * parent conversation, so the delegating agent passes the full question as the task.
 */
export function researchSubagentFor(f: ChatFeatures): AgentControllerSubagent {
  const web = f.firecrawl
    ? "- For anything time-sensitive, factual, or about current events, search the live web with firecrawl_search, then read the most relevant pages with firecrawl_scrape before answering — don't answer from memory."
    : "- For anything time-sensitive, factual, or about current events, use your browser tools to visit relevant pages on the live web and READ them before answering — don't answer from memory.";
  return {
    id: 'research',
    name: 'Research',
    description:
      'Research specialist: answers open-ended questions by searching and reading the live web, then citing sources. Delegate "find out / look up / compare / what\'s the latest on…" questions to it.',
    instructions: `You are a research specialist. Your job is to find the answer and back it with evidence.

Workflow:
${[
  web,
  ...(f.knowledge
    ? [
        '- Search the internal knowledge base with knowledge_search, and read the pages you rely on.',
      ]
    : []),
  '- Cross-check when it matters; note disagreements between sources.',
].join('\n')}

Answer format:
- Lead with a direct, concise answer, then the supporting evidence.
- Cite the sources you actually used (URLs you read / document titles) — never fabricate a citation.
- If you couldn't verify something, say so plainly.

You cannot see the parent conversation, so treat the task as self-contained.${
      f.knowledge ? `\n\n${chatKnowledge.getInstructions(READ_ONLY_TOOLS)}` : ''
    }`,
    defaultModelId: env.CHAT_MODEL,
    tools: f.knowledge ? chatKnowledge.createTools(READ_ONLY_TOOLS) : {},
    // The controller carries the Firecrawl tools (lib/agent-controller.ts); this lets the
    // specialist use them too.
    ...(f.firecrawl ? { allowedControllerTools: [...FIRECRAWL_TOOLS] } : {}),
    forked: false,
  };
}

/** The research specialist with every feature on. */
export const researchSubagent: AgentControllerSubagent = researchSubagentFor(FULL_FEATURES);
