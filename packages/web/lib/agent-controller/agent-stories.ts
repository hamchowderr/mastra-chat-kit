// The Agents page as stories (bead mastra-chat-kit-m7r.19): the row of agents and its order, and
// the parts of one agent's story. No UI.

import { isUnread } from './monitor-extras';
import { type MonitorCard, type MonitorStatus, STATUS_LABEL } from './use-agent-monitor';

/** What the ring around an agent says, most urgent first. */
export type Ring = 'waiting' | 'failed' | 'working' | 'new' | 'none';

export type StoryAgent = {
  id: string;
  name: string;
  ring: Ring;
  /** What its face shows: the most urgent of its conversations. */
  status: MonitorStatus;
  tool?: string;
  /** Its conversations. */
  cards: MonitorCard[];
  /** Conversations of other agents it is helping in now. */
  helping: MonitorCard[];
};

type Seen = Record<string, number>;

const BUSY: ReadonlySet<MonitorStatus> = new Set(['working', 'quiet']);
/** Not over: it runs, waits for its turn, or is on hold. */
const NOW: ReadonlySet<MonitorStatus> = new Set([
  'working',
  'quiet',
  'paused',
  'queued',
  'no-signal',
]);

/** Failed, and the person has not opened it since. */
const newlyFailed = (card: MonitorCard, seen: Seen) =>
  card.status === 'failed' && isUnread(card, seen[card.threadId]);

function stateOf(
  cards: MonitorCard[],
  helping: MonitorCard[],
  seen: Seen,
): Pick<StoryAgent, 'ring' | 'status' | 'tool'> {
  if (cards.some((c) => c.status === 'needs-you')) return { ring: 'waiting', status: 'needs-you' };
  if (cards.some((c) => newlyFailed(c, seen))) return { ring: 'failed', status: 'failed' };
  const busy = cards.find((c) => c.status === 'working') ?? cards.find((c) => BUSY.has(c.status));
  if (busy) {
    return { ring: 'working', status: busy.status, ...(busy.tool ? { tool: busy.tool } : {}) };
  }
  // A helper has no status of its own: it works while the agent it helps does.
  if (helping.length) return { ring: 'working', status: 'working' };
  const held = cards.find((c) => NOW.has(c.status));
  const fresh = cards.some((c) => isUnread(c, seen[c.threadId]));
  if (fresh) return { ring: 'new', status: held?.status ?? 'done' };
  return { ring: 'none', status: held?.status ?? 'sleeping' };
}

/** Every agent: the chat, the specialists, and any other with a conversation. */
export function storyAgents(
  cards: MonitorCard[],
  specialists: { id: string; name: string }[],
  seen: Seen,
): StoryAgent[] {
  const agents = new Map<string, { name: string; cards: MonitorCard[]; helping: MonitorCard[] }>();
  const add = (id: string, name: string) => {
    const agent = agents.get(id) ?? { name, cards: [], helping: [] };
    agents.set(id, agent);
    return agent;
  };
  add('chat', 'Chat');
  for (const { id, name } of specialists) add(id, name);
  for (const card of cards) add(card.agentId, card.agentName).cards.push(card);
  for (const card of cards) {
    if (card.helper && card.helper !== card.agentId && BUSY.has(card.status)) {
      agents.get(card.helper)?.helping.push(card);
    }
  }
  return [...agents].map(([id, agent]) => ({
    id,
    ...agent,
    ...stateOf(agent.cards, agent.helping, seen),
  }));
}

const RANK: Record<Ring, number> = { waiting: 0, failed: 1, working: 2, new: 2, none: 3 };

/** The row's order, and who was waiting or had failed when it was made. */
export type Line = { ids: string[]; urgent: Record<string, Ring> };

/**
 * The row's order. It is set once; after that only an agent that starts waiting or fails moves,
 * behind the others that wait, so that nothing slips away under the person's pointer.
 */
export function lineUp(before: Line | undefined, agents: StoryAgent[]): Line {
  const ringOf = new Map(agents.map((a) => [a.id, a.ring]));
  const urgent = Object.fromEntries(
    agents.filter((a) => RANK[a.ring] < 2).map((a) => [a.id, a.ring]),
  );
  if (!before) {
    return {
      ids: [...agents].sort((a, b) => RANK[a.ring] - RANK[b.ring]).map((a) => a.id),
      urgent,
    };
  }
  const known = new Set(before.ids);
  const moves = Object.entries(urgent)
    .filter(([id, ring]) => RANK[before.urgent[id] ?? 'none'] > RANK[ring])
    .sort(([, a], [, b]) => RANK[a] - RANK[b]);
  const moving = new Set(moves.map(([id]) => id));
  const ids = [
    ...before.ids.filter((id) => ringOf.has(id)),
    ...agents.filter((a) => !known.has(a.id)).map((a) => a.id),
  ].filter((id) => !moving.has(id));
  for (const [id, ring] of moves) {
    const behind = ids.findLastIndex((other) => {
      const r = urgent[other];
      return r !== undefined && RANK[r] <= RANK[ring];
    });
    ids.splice(behind + 1, 0, id);
  }
  return { ids, urgent };
}

/** Whether two orders are the same, so that nothing has to be drawn again. */
export const sameLine = (a: Line | undefined, b: Line): boolean =>
  a !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** The parts of a story, in order. Each has one line at the top with its name under it. */
export type Part = 'needs-you' | 'now' | 'earlier' | 'knowledge';

/** One step of a story: a conversation, or a part that is one step. */
export type Step = {
  /** `thread:<id>`, `earlier` or `knowledge`. */
  id: string;
  part: Part;
  /** The part's name while this step is open. */
  name: string;
  card?: MonitorCard;
};

export const threadStep = (threadId: string) => `thread:${threadId}`;

/** Conversations that are over, the latest first. */
export const earlierOf = (agent: StoryAgent, open?: string): MonitorCard[] =>
  agent.cards
    .filter(
      (c) => c.status !== 'needs-you' && !NOW.has(c.status) && threadStep(c.threadId) !== open,
    )
    .sort((a, b) => b.since - a.since);

/**
 * The steps of an agent's story; a part without content is left out. The step that is `open`
 * stays when its conversation ends, so that nobody loses what they are reading.
 */
export function stepsOf(
  agent: StoryAgent,
  { seen, reads, open }: { seen: Seen; reads: boolean; open?: string | undefined },
): Step[] {
  const longest = (a: MonitorCard, b: MonitorCard) => a.since - b.since;
  const step = (part: Part, name: string) => (card: MonitorCard) => ({
    id: threadStep(card.threadId),
    part,
    name,
    card,
  });
  const waiting = agent.cards.filter((c) => c.status === 'needs-you').sort(longest);
  const failed = agent.cards.filter(
    (c) => newlyFailed(c, seen) || (c.status === 'failed' && threadStep(c.threadId) === open),
  );
  const now = [...agent.cards, ...agent.helping].filter((c) => NOW.has(c.status));
  const ended = earlierOf(agent).filter((c) => !failed.includes(c));
  const kept = ended.filter((c) => threadStep(c.threadId) === open);
  const steps: Step[] = [
    ...waiting.map(step('needs-you', 'Needs you')),
    ...failed.map(step('needs-you', 'Failed')),
    ...now.map(step('now', 'Now')),
    ...kept.map((c) => step('now', STATUS_LABEL[c.status])(c)),
  ];
  if (ended.length > kept.length) steps.push({ id: 'earlier', part: 'earlier', name: 'Earlier' });
  if (reads) steps.push({ id: 'knowledge', part: 'knowledge', name: 'Knowledge' });
  return steps;
}

/** The parts of a story for the lines at its top: the name, and where in it the open step is. */
export function partsOf(steps: Step[], open: Step | undefined) {
  const parts: { part: Part; name: string; first: string; count: number; at?: number }[] = [];
  for (const step of steps) {
    let part = parts.at(-1);
    if (part?.part !== step.part) {
      part = { part: step.part, name: step.name, first: step.id, count: 0 };
      parts.push(part);
    }
    if (step.id === open?.id) {
      part.at = part.count;
      part.name = step.name;
    }
    part.count += 1;
  }
  return parts;
}

/** Whether a step waits for the person, so the story does not move on by itself. */
export const holds = (step: Step | undefined): boolean => step?.part === 'needs-you';

/** "3 waiting on you", "2 failed" and "14 of 200 working". */
export function countsOf(agents: StoryAgent[]) {
  const count = (ring: Ring) => agents.filter((a) => a.ring === ring).length;
  return { waiting: count('waiting'), failed: count('failed'), working: count('working') };
}
