// Where everything goes on the knowledge map's Circle (bead mastra-chat-kit-m7r.4), for one
// agent in the middle: how close a page sits is how recently that agent opened it, its slice
// is its topic, its size is how often. Plain numbers, no UI: a component draws them.

import type { MonitorCard } from './use-agent-monitor';
import type { MapConversation, MapPage } from './use-knowledge-map';

/** The rings, from the middle out: the distance of their pages and their outer edge. */
export const RINGS = [
  { name: 'Today', at: 139, edge: 172 },
  { name: 'This week', at: 203, edge: 235 },
  { name: '2 weeks', at: 262, edge: 292 },
  { name: 'Longer', at: 321, edge: 350 },
] as const;

/** Where the slices begin, outside the agent. */
export const SLICE_FROM = 70;

/** Degrees left free at the top, for the rings' names. */
const GAP = 30;
/** Neighbors sit this much nearer and farther than their ring's middle, to fit more. */
const STAGGER = [13, -13];
/** With more marks than this, they use four lanes of a ring instead of two. */
const CROWDED = 120;
const CROWDED_STAGGER = [18, -6, 6, -18];
/** Mark sizes: a page the agent never opened, then from one open to its most-opened page. */
const NEVER = 11;
const SMALLEST = 12;
const LARGEST = 20;
const CONVERSATION = 11;
/** A speech bubble smaller than this is a dot. */
const CONVERSATION_LEAST = 5;
/** Marks never shrink below this part of their size, however full the map is. */
const MIN_SCALE = 0.25;

export const NO_TOPIC = 'No topic yet';

/** A place in a drawing, from the drawing's middle. */
export type Placed = { x: number; y: number; r: number };

export type PlacedPage = Placed & {
  page: MapPage;
  /** The agent's opens. */
  opens: number;
};

export type CircleMark = PlacedPage & {
  /** Index into RINGS. */
  ring: number;
  /** Degrees clockwise from the top. */
  angle: number;
  /** Epoch ms of this agent's last open. */
  last?: number;
};

/** A conversation, in the slice of the newest page it opened or changed. */
export type TalkMark = Placed & {
  talk: MapConversation;
  topicId?: string;
  ring: number;
  /** Epoch ms of the last time this agent opened or changed a page in it. */
  last?: number;
};

export type CircleTopic = {
  /** Missing for the pages without a topic. */
  id?: string;
  name: string;
  /** Degrees clockwise from the top. */
  from: number;
  to: number;
  pages: number;
  opens: number;
  /** Its part of the agent's opens, 0 to 1. */
  share: number;
};

export type Circle = { topics: CircleTopic[]; marks: CircleMark[]; talks: TalkMark[] };

/** The point `radius` from the middle at `angle` degrees clockwise from the top. */
export function pointAt(angle: number, radius: number): [x: number, y: number] {
  const a = ((angle - 90) * Math.PI) / 180;
  return [Math.cos(a) * radius, Math.sin(a) * radius];
}

/** The ring for a page last opened at `last`, by calendar day in the viewer's time zone. */
export function ringOf(last: number | undefined, now: number): number {
  if (last === undefined) return 3;
  const daysAgo = (days: number) => {
    const day = new Date(now);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - days);
    return day.getTime();
  };
  if (last >= daysAgo(0)) return 0;
  if (last >= daysAgo(6)) return 1;
  if (last >= daysAgo(13)) return 2;
  return 3;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** The largest scale, up to 1, at which no two marks overlap. */
export function overlapScale(marks: Placed[]): number {
  let scale = 1;
  marks.forEach((a, i) => {
    for (const b of marks.slice(i + 1)) {
      scale = Math.min(scale, (Math.hypot(a.x - b.x, a.y - b.y) - 2) / (a.r + b.r));
    }
  });
  return Math.max(MIN_SCALE, scale);
}

/**
 * The Circle for one agent. An angle depends only on the pages and conversations shown, so
 * picking another agent moves marks nearer or farther, never around. `all` names the topics
 * whose own page is not shown.
 */
export function circleOf(
  pages: MapPage[],
  agentId: string,
  now: number,
  all: MapPage[] = pages,
  conversations: MapConversation[] = [],
): Circle {
  const names = new Map(all.map((p) => [p.id, p.name]));
  const groups = new Map<string | undefined, MapPage[]>();
  for (const page of pages) {
    const group = groups.get(page.topicId);
    if (group) group.push(page);
    else groups.set(page.topicId, [page]);
  }
  const shown = new Map(pages.map((p) => [p.id, p]));
  const talksOf = new Map<string | undefined, MapConversation[]>();
  let talks = 0;
  for (const talk of [...conversations].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const page = talk.pages.flatMap((t) => shown.get(t.pageId) ?? [])[0];
    if (!page) continue;
    talksOf.set(page.topicId, [...(talksOf.get(page.topicId) ?? []), talk]);
    talks += 1;
  }
  const topics = [...groups]
    .map(([id, own]) => ({
      id,
      name: id === undefined ? NO_TOPIC : (names.get(id) ?? id),
      pages: own.sort(byName),
    }))
    // Pages without a topic come last.
    .sort((a, b) => Number(a.id === undefined) - Number(b.id === undefined) || byName(a, b));

  const opensOf = (page: MapPage) => page.opens[agentId]?.count ?? 0;
  const total = pages.reduce((sum, p) => sum + opensOf(p), 0);
  const most = Math.max(1, ...pages.map(opensOf));
  // Each topic gets a place per page and conversation, and a little room around them.
  const step = (360 - GAP) / Math.max(1, pages.length + talks + topics.length * 0.4);

  const lanes = pages.length + talks > CROWDED ? CROWDED_STAGGER : STAGGER;
  const lane = (i: number) => lanes[i % lanes.length] ?? 0;

  const circle: Circle = { topics: [], marks: [], talks: [] };
  let angle = GAP / 2;
  for (const topic of topics) {
    const from = angle;
    angle += step * 0.2;
    topic.pages.forEach((page, i) => {
      const { last } = page.opens[agentId] ?? {};
      const opens = opensOf(page);
      const ring = ringOf(last, now);
      const at = angle + step / 2;
      const [x, y] = pointAt(at, (RINGS[ring]?.at ?? 0) + lane(i));
      circle.marks.push({
        page,
        ring,
        angle: at,
        x,
        y,
        r: opens ? SMALLEST + (LARGEST - SMALLEST) * Math.sqrt(opens / most) : NEVER,
        opens,
        ...(last !== undefined ? { last } : {}),
      });
      angle += step;
    });
    talksOf.get(topic.id)?.forEach((talk, i) => {
      const times = talk.pages.flatMap((t) =>
        t.agentId === agentId ? [t.opened ?? 0, t.changed ?? 0] : [],
      );
      const last = times.length ? Math.max(...times) : undefined;
      const ring = ringOf(last, now);
      const [x, y] = pointAt(
        angle + step / 2,
        (RINGS[ring]?.at ?? 0) + lane(topic.pages.length + i),
      );
      circle.talks.push({
        talk,
        ring,
        x,
        y,
        r: CONVERSATION,
        ...(topic.id !== undefined ? { topicId: topic.id } : {}),
        ...(last !== undefined ? { last } : {}),
      });
      angle += step;
    });
    angle += step * 0.2;
    const opens = topic.pages.reduce((sum, p) => sum + opensOf(p), 0);
    circle.topics.push({
      ...(topic.id !== undefined ? { id: topic.id } : {}),
      name: topic.name,
      from,
      to: angle,
      pages: topic.pages.length,
      opens,
      share: total ? opens / total : 0,
    });
  }
  const placed = [...circle.marks, ...circle.talks];
  const scale = overlapScale(placed);
  for (const mark of placed) mark.r *= scale;
  for (const talk of circle.talks) talk.r = Math.max(CONVERSATION_LEAST, talk.r);
  return circle;
}

/** "42%", "<1%", or "none" for a topic the agent never opened. */
export function shareText({ share, opens }: Pick<CircleTopic, 'share' | 'opens'>): string {
  if (!opens) return 'none';
  return share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`;
}

/** Runs that have not ended: a run that waits on the person still has its page open. */
const RUNNING: ReadonlySet<MonitorCard['status']> = new Set(['working', 'quiet', 'needs-you']);

/** The agent's runs that have not ended: its own, and those of agents it helps. */
export function runsOf(cards: MonitorCard[], agentId: string): MonitorCard[] {
  return cards.filter(
    (c) => RUNNING.has(c.status) && (c.agentId === agentId || c.helper === agentId),
  );
}

/**
 * The page the agent has open: the one it opened last, until it opens another or the run it
 * opened it in ends. A read itself is over too fast to see.
 */
export function openPage(
  pages: MapPage[],
  cards: MonitorCard[],
  agentId: string,
): MapPage | undefined {
  const started = Math.min(...runsOf(cards, agentId).map((c) => c.startedAt ?? c.since));
  let open: MapPage | undefined;
  for (const page of pages) {
    const last = page.opens[agentId]?.last;
    // Made-up opens belong to no run.
    if (last === undefined || page.test || last < started) continue;
    if (last > (open?.opens[agentId]?.last ?? 0)) open = page;
  }
  return open;
}
