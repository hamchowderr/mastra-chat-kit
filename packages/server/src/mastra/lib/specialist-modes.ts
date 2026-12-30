/**
 * The specialists (code, research, writer, review, data) as controller modes, so each can
 * speak in a thread of its own: a work thread runs as one (`agents` on the work threads),
 * and a person can switch a chat to one and talk to it directly. As subagents they only
 * ever answer the chat agent; as modes they answer the person.
 *
 * A mode is Mastra's way to give the one backing agent another profile on the same Session
 * (`AgentControllerMode`): instructions layered over the agent's own, tools added beside
 * its own (`additionalTools`), and an allowlist when the specialist is narrower than the
 * chat (`availableTools`). The subagent definitions stay the source of truth, so a
 * specialist reads the same as a mode and as a subagent.
 */

import type { AgentControllerMode, AgentControllerSubagent } from '@mastra/core/agent-controller';
import { PASS_TURN_TOOL } from './group-threads';
import { LIST_THREADS_TOOL, MESSAGE_THREAD_TOOL, READ_THREAD_TOOL } from './work-thread-steering';
import type { ThreadAgent } from './work-threads';

/** Marks a specialist's mode id, keeping it apart from the chat's own modes (`chat`, `plan`). */
export const MODE_PREFIX = 'as-';

/** A specialist's mode id. */
export function specialistModeId(id: string): string {
  return `${MODE_PREFIX}${id}`;
}

/**
 * What a narrowed specialist keeps beside its own allowlist: asking the person, its
 * checklist, reaching the other threads, and passing the turn in a group thread. Mastra's interaction and bookkeeping tools,
 * none of which changes anything.
 */
const ALWAYS_AVAILABLE = [
  'ask_user',
  'task_write',
  'task_update',
  'task_complete',
  'task_check',
  LIST_THREADS_TOOL,
  READ_THREAD_TOOL,
  MESSAGE_THREAD_TOOL,
  PASS_TURN_TOOL,
] as const;

/** One specialist as a mode. Its instructions must be plain text (all the kit's are). */
export function specialistMode(subagent: AgentControllerSubagent): AgentControllerMode {
  if (typeof subagent.instructions !== 'string') {
    throw new Error(`The ${subagent.id} specialist needs plain-text instructions to be a mode.`);
  }
  const narrowed = subagent.allowedWorkspaceTools;
  return {
    id: specialistModeId(subagent.id),
    name: subagent.name,
    description: subagent.description,
    ...(subagent.defaultModelId ? { defaultModelId: subagent.defaultModelId } : {}),
    instructions: `In this conversation you are ${subagent.name}, talking with the person directly (not a subagent reporting to another agent). Reply to them in your own words.\n\n${subagent.instructions}`,
    ...(subagent.tools ? { additionalTools: subagent.tools } : {}),
    ...(narrowed
      ? {
          availableTools: [
            ...narrowed,
            ...Object.keys(subagent.tools ?? {}),
            ...(subagent.allowedControllerTools ?? []),
            ...ALWAYS_AVAILABLE,
          ],
        }
      : {}),
    metadata: { specialist: subagent.id },
  };
}

/** The specialists as the work threads' `agents`: who a thread can run as. */
export function threadAgentsFor(subagents: readonly AgentControllerSubagent[]): ThreadAgent[] {
  return subagents.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    modeId: specialistModeId(s.id),
  }));
}
