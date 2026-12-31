import { Agent } from '@mastra/core/agent';
import { askUserTool } from '@mastra/core/tools';
import { env } from '../../lib/env';
import { createDefaultMemory } from '../lib/memory';
import { defaultInputProcessors, defaultOutputProcessors } from '../lib/processors';
import {
  CURRENT_TIME_INSTRUCTIONS,
  promptCacheProcessors,
  timeSignals,
  UserTimeZoneProcessor,
} from '../lib/turn-context';
import { deleteNote, listNotes, saveNote } from '../tools/notes';
import { getWeather } from './chat';

/**
 * # Assistant: one plain Mastra agent, without the AgentController
 *
 * The sample for a chat that talks to a single agent over Mastra's own agent routes
 * (/api/agents/assistant/...). routes/agent-guard.ts decides what a browser may send.
 *
 * What waits for the user:
 * - `save_note` and `delete_note` carry `requireApproval: true` themselves
 *   (tools/notes.ts), so no request can run them unasked.
 * - `ask_user` is Mastra's question tool: it suspends the run until the answer arrives.
 * - The helper's `delete_note` waits in this agent's conversation, not in its own.
 */

/** The helper the assistant hands tidying to. */
const noteKeeper = new Agent({
  id: 'note-keeper',
  name: 'Note keeper',
  description: "Tidies the user's saved notes: finds old or repeated ones and deletes them.",
  instructions:
    'You tidy saved notes. Call list_notes first, then delete_note for each note the task asks you to remove. Report what you deleted, and what the user declined.',
  model: env.CHAT_MODEL,
  tools: { list_notes: listNotes, delete_note: deleteNote },
});

export const assistantAgent = new Agent({
  id: 'assistant',
  name: 'Assistant',
  description: 'A single agent with memory, notes, questions and one helper.',
  instructions: `You are a helpful, concise assistant.

- When the user asks about weather, call getWeather.
- When the user wants something remembered as a note, call save_note. To see their notes, call list_notes.
- To tidy or delete notes, hand the task to the note keeper, with everything it needs to know.
- When a detail is missing and you can't sensibly assume it, ask with ask_user, one question at a time, with options when the likely answers are known.
- If the user declines a tool, don't call it again unless they ask.
- Never make up a tool's result.

${CURRENT_TIME_INSTRUCTIONS}`,
  model: env.CHAT_MODEL,
  tools: {
    getWeather,
    list_notes: listNotes,
    save_note: saveNote,
    ask_user: askUserTool,
  },
  agents: { noteKeeper },
  memory: createDefaultMemory(),
  signals: [timeSignals()],
  inputProcessors: [
    ...defaultInputProcessors,
    new UserTimeZoneProcessor(),
    ...promptCacheProcessors(env.PROMPT_CACHE),
  ],
  outputProcessors: defaultOutputProcessors,
});
