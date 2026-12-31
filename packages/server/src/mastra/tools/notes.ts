import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { runUser } from '../lib/run-user';

/**
 * # Notes: the sample assistant's own tools (agents/assistant.ts)
 *
 * Reading is free, and saving or deleting waits for the user: those two set
 * `requireApproval: true` on the tool itself. A request can't switch that off, while an
 * agent's `requireToolApproval` default can be overridden by the request.
 *
 * Notes live in memory and are gone after a restart. Put your own service here.
 */

type Note = { id: string; text: string };

const MAX_NOTES = 100;
const notesByUser = new Map<string, Note[]>();

const note = z.object({ id: z.string(), text: z.string() });

export const listNotes = createTool({
  id: 'list_notes',
  description: "List the user's saved notes, with their ids.",
  inputSchema: z.object({}),
  outputSchema: z.object({ notes: z.array(note) }),
  execute: async (_input, ctx) => ({ notes: notesByUser.get(runUser(ctx)) ?? [] }),
});

export const saveNote = createTool({
  id: 'save_note',
  description: 'Save a note for the user. The user is asked first.',
  inputSchema: z.object({ text: z.string().min(1).max(2000).describe('The note.') }),
  outputSchema: note,
  requireApproval: true,
  execute: async ({ text }, ctx) => {
    const owner = runUser(ctx);
    const notes = notesByUser.get(owner) ?? [];
    const saved = { id: String(Number(notes.at(-1)?.id ?? 0) + 1), text };
    notesByUser.set(owner, [...notes, saved].slice(-MAX_NOTES));
    return saved;
  },
});

export const deleteNote = createTool({
  id: 'delete_note',
  description: "Delete one of the user's notes by its id. The user is asked first.",
  inputSchema: z.object({ id: z.string().describe("The note's id, from list_notes.") }),
  outputSchema: z.object({ deleted: z.boolean() }),
  requireApproval: true,
  execute: async ({ id }, ctx) => {
    const owner = runUser(ctx);
    const before = notesByUser.get(owner) ?? [];
    const after = before.filter((n) => n.id !== id);
    notesByUser.set(owner, after);
    return { deleted: after.length < before.length };
  },
});
