// Which agents read a knowledge page, and what they have open (bead mastra-chat-kit-m7r.13).
// No UI.

import { writerOf } from './knowledge-pages';
import type { MonitorCard } from './use-agent-monitor';
import type { MapPage } from './use-knowledge-map';

export const NO_TOPIC = 'No topic yet';

/** The agents that read a page, the one that read it most first. */
export function readersOf(page: Pick<MapPage, 'opens'>): string[] {
  return Object.entries(page.opens)
    .filter(([, { count }]) => count > 0)
    .sort(([a, x], [b, y]) => y.count - x.count || (a < b ? -1 : 1))
    .map(([id]) => id);
}

export const readsOf = (page: Pick<MapPage, 'opens'>): number =>
  Object.values(page.opens).reduce((sum, { count }) => sum + count, 0);

/** The agents that read a page before its last change, unless the change was their own. */
export function behindOn(page: MapPage): string[] {
  // Writing it is no change. Only made-up reads are older than their page.
  if (page.updatedAt <= page.createdAt) return [];
  const writer = writerOf(page.updatedBy);
  return readersOf(page).filter(
    (id) =>
      (page.opens[id]?.last ?? 0) < page.updatedAt &&
      !(writer.kind === 'agent' && writer.id === id),
  );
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

/** "Chat", "Chat and Writer", "Chat, Writer, Data and 2 more". */
export function listed(names: string[], most = 4): string {
  const shown = names.length > most ? names.slice(0, most - 1) : names;
  const rest = names.length - shown.length;
  const all = rest ? [...shown, `${rest} more`] : shown;
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}
