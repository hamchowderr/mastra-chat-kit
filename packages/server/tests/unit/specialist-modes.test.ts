import { describe, expect, it } from 'vitest';
import { reviewerSubagent } from '../../src/mastra/agents/reviewer';
import { writerSubagent } from '../../src/mastra/agents/writer';
import {
  specialistMode,
  specialistModeId,
  threadAgentsFor,
} from '../../src/mastra/lib/specialist-modes';

describe('specialist modes', () => {
  it('turns a specialist into a mode that talks to the person', () => {
    const mode = specialistMode(writerSubagent);
    expect(mode.id).toBe('as-writer');
    expect(mode.instructions).toMatch(/^In this conversation you are /);
    expect(mode.instructions).toContain(writerSubagent.instructions as string);
    // An unrestricted specialist keeps the chat's tools.
    expect(mode.availableTools).toBeUndefined();
  });

  it("keeps a read-only specialist read-only: its allowlist plus Mastra's interaction tools", () => {
    const mode = specialistMode(reviewerSubagent);
    for (const tool of reviewerSubagent.allowedWorkspaceTools ?? []) {
      expect(mode.availableTools).toContain(tool);
    }
    expect(mode.availableTools).toContain('ask_user');
    expect(mode.availableTools).toContain('message_thread');
    const changes = (t: string) => !t.startsWith('task_') && /write|edit|delete|execute/.test(t);
    expect(mode.availableTools?.some(changes)).toBe(false);
  });

  it('names each as a work-thread agent running in its mode', () => {
    expect(threadAgentsFor([writerSubagent])).toEqual([
      expect.objectContaining({ id: 'writer', modeId: specialistModeId('writer') }),
    ]);
  });
});
