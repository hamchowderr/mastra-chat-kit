/**
 * Group threads: the person and two to six specialists in one work thread. Mastra has no
 * group chat, so it is built from its parts: each specialist is a controller mode
 * (lib/specialist-modes.ts), one Session runs the thread, and between replies the Session
 * switches mode (`session.mode.switch`) and is woken with a transient system reminder
 * (`queueSignal`), which the next speaker reads and the thread never shows.
 *
 * Who replies (the owner's rule): the agents the person names with `@name` reply, in the
 * order named; if nobody is named, the group's lead (its first member) replies. Any speaker
 * can hand the turn to another member with `pass_turn`. At most `maxReplies` (default
 * `MAX_GROUP_REPLIES`) agent replies follow one message, so a group can't talk forever.
 */

import type { Session } from '@mastra/core/agent-controller';
import type { MastraStorage } from '@mastra/core/storage';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { isShownMessage, isWorkThreadReport, messageText } from './thread-utils';
import { type WorkThreadInfo, workThreadOf } from './work-thread-info';

export const PASS_TURN_TOOL = 'pass_turn';

/** Agent replies one message from the person (or the main chat) may get at most. */
export const MAX_GROUP_REPLIES = 6;

/** The fewest and most specialists a group thread holds. */
export const MIN_GROUP = 2;
export const MAX_GROUP = 6;

/**
 * Thread metadata key: which member wrote each reply, oldest first, as [message id, agent id].
 * A list, because Postgres does not keep the order of an object's keys.
 */
export const SPEAKERS_KEY = 'chatKitSpeakers';

/** The saved speakers of a thread. Threads from before the list hold an object. */
export function speakersOf(metadata: unknown): [messageId: string, agentId: string][] {
  const saved = (metadata as Record<string, unknown> | null | undefined)?.[SPEAKERS_KEY];
  if (Array.isArray(saved)) return saved;
  return saved && typeof saved === 'object' ? Object.entries(saved as Record<string, string>) : [];
}

/** How many replies' speakers a thread keeps. */
const SPEAKERS_KEPT = 300;

export type GroupMember = { id: string; name: string; modeId: string };

/** The members named with `@` in a message, in the order named, each once. */
export function namedMembers<M extends { id: string; name: string }>(
  text: string,
  members: readonly M[],
): M[] {
  const hits: Array<{ at: number; member: M }> = [];
  for (const member of members) {
    const names = [member.name, member.id].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(^|[^\\w@])@(${names.join('|')})(?![\\w-])`, 'i');
    const found = re.exec(text);
    if (found) hits.push({ at: found.index, member });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.member);
}

type Chain = {
  /** Agent replies so far to the current message. */
  replies: number;
  /** Members still to reply, by agent id. */
  queue: string[];
  /** A hand-off the current speaker asked for. */
  passTo?: { id: string; note?: string } | undefined;
  /** The run going now was started by this router, so it continues the chain. */
  routed: boolean;
  /** No reply yet: the first to end reads who the message named. */
  fresh: boolean;
};

/**
 * The conversation going on in each group thread, by thread id. Kept for the process, not per
 * router, so `pass_turn` (a controller tool) and the router running the thread share it
 * however many routers a host makes; thread ids are unique, so they never collide.
 */
const chains = new Map<string, Chain>();

export function createGroupRouter(config: {
  storage: MastraStorage;
  /** The specialists a member can be, with their modes. */
  agents: readonly GroupMember[];
  maxReplies?: number | undefined;
}) {
  const maxReplies = config.maxReplies ?? MAX_GROUP_REPLIES;

  const memory = async () => {
    const store = await config.storage.getStore('memory');
    if (!store) throw new Error('group threads need a memory store');
    return store;
  };

  /** The group's members with their modes; empty for a thread that is not a group. */
  function membersOf(info: WorkThreadInfo | undefined): GroupMember[] {
    return (info?.members ?? []).flatMap((m) => {
      const agent = config.agents.find((a) => a.id === m.id);
      return agent ? [agent] : [];
    });
  }

  /** The member whose mode the Session is in now. */
  function speaking(session: Session, members: readonly GroupMember[]) {
    const modeId = session.mode.get();
    return members.find((m) => m.modeId === modeId);
  }

  /** The person's (or main chat's) latest message in the thread. */
  async function latestAsk(session: Session, threadId: string): Promise<string> {
    const messages = await session.thread.listMessages({ threadId, limit: 12 });
    for (const m of [...messages].reverse()) {
      if (m?.role === 'assistant' || !isShownMessage(m) || isWorkThreadReport(m)) continue;
      const text = messageText(m);
      if (text) return text;
    }
    return '';
  }

  /**
   * The member a message goes to first: the first one it names, else the lead. Undefined
   * for a thread that is not a group. Called before the message is sent, so the right
   * specialist answers it.
   */
  function firstSpeaker(info: WorkThreadInfo | undefined, text: string): GroupMember | undefined {
    const members = membersOf(info);
    if (members.length === 0) return undefined;
    return namedMembers(text, members)[0] ?? members[0];
  }

  /** A run is starting: one the router did not start begins a new chain. */
  function runStarted(threadId: string) {
    const chain = chains.get(threadId);
    if (chain?.routed) {
      chain.routed = false;
      return;
    }
    chains.set(threadId, { replies: 0, queue: [], routed: false, fresh: true });
  }

  /** Records who wrote a reply, for the thread view after a reload. */
  async function recordSpeaker(threadId: string, messageId: string, agentId: string) {
    const store = await memory();
    await store.updateThreadMetadata({
      id: threadId,
      update: (thread) => {
        const before = speakersOf(thread.metadata);
        const known = before.find(([id]) => id === messageId);
        if (known?.[1] === agentId) return undefined;
        const others = before.filter((entry) => entry !== known);
        return { [SPEAKERS_KEY]: [...others, [messageId, agentId]].slice(-SPEAKERS_KEPT) };
      },
    });
  }

  /**
   * A run ended normally: hands the thread to the next member, or ends the chain and puts the
   * lead back in front. Resolves to whether another member was woken.
   */
  async function runEnded(threadId: string, session: Session): Promise<boolean> {
    const store = await memory();
    const info = workThreadOf(await store.getThreadById({ threadId }));
    const members = membersOf(info);
    const chain = chains.get(threadId);
    if (members.length < MIN_GROUP || !chain) {
      chains.delete(threadId);
      return false;
    }
    const current = speaking(session, members);
    chain.replies += 1;
    if (chain.fresh) {
      chain.fresh = false;
      // Everyone the message named replies, in order; the first already has.
      const named = namedMembers(await latestAsk(session, threadId), members);
      chain.queue = named.filter((m) => m.id !== current?.id).map((m) => m.id);
    }
    const pass = chain.passTo;
    chain.passTo = undefined;
    const nextId = pass?.id ?? chain.queue.shift();
    const next = members.find((m) => m.id === nextId);
    if (!next || chain.replies >= maxReplies) {
      chains.delete(threadId);
      const lead = members[0];
      if (lead && session.mode.get() !== lead.modeId) {
        await session.mode.switch({ modeId: lead.modeId });
      }
      return false;
    }
    chain.queue = chain.queue.filter((id) => id !== next.id);
    chain.routed = true;
    if (session.mode.get() !== next.modeId) await session.mode.switch({ modeId: next.modeId });
    const from = current ? current.name : 'The group';
    const why = pass
      ? `${from} passed the conversation to you${pass.note ? `: ${pass.note}` : '.'}`
      : 'The person asked for you by name in their last message.';
    await session.queueSignal({
      type: 'system-reminder',
      transient: true,
      contents: `${why} You are ${next.name} in a group thread with ${members.map((m) => m.name).join(', ')}. Reply to the group in your own words; the replies above are from the other members.`,
    });
    return true;
  }

  const passTurn = createTool({
    id: PASS_TURN_TOOL,
    description: `In a group thread, hand the conversation to another member when they should take it from here: say who and, in a line, what you need from them. They reply after you finish this reply. At most ${maxReplies} replies follow one message from the person, so pass only when it helps. Not in an ordinary thread.`,
    inputSchema: z.object({
      to: z.string().min(1).max(64).describe("The member's name or id."),
      note: z.string().max(400).optional().describe('What you need from them.'),
    }),
    requireApproval: () => false,
    execute: async ({ to, note }, ctx) => {
      const threadId = (ctx as { agent?: { threadId?: string } } | undefined)?.agent?.threadId;
      if (!threadId) throw new Error('Only a group thread can pass the turn.');
      const store = await memory();
      // The thread's own member list: the router running it maps members to modes.
      const members = workThreadOf(await store.getThreadById({ threadId }))?.members ?? [];
      if (members.length < MIN_GROUP) throw new Error('This is not a group thread.');
      const key = to.trim().toLowerCase();
      const target = members.find((m) => m.id === key || m.name.toLowerCase() === key);
      if (!target) {
        throw new Error(
          `No member called ${to}. Members: ${members.map((m) => m.name).join(', ')}.`,
        );
      }
      const chain = chains.get(threadId);
      if (!chain) throw new Error('There is no conversation going to pass.');
      chain.passTo = { id: target.id, ...(note ? { note } : {}) };
      return { passedTo: target.name };
    },
  });

  return { firstSpeaker, membersOf, runStarted, runEnded, recordSpeaker, speaking, passTurn };
}

export type GroupRouter = ReturnType<typeof createGroupRouter>;
