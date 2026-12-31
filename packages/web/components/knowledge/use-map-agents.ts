'use client';

import type { MapAgent } from '@/components/knowledge/map-units';
import { openPage, runsOf } from '@/lib/agent-controller/knowledge-readers';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import type {
  MonitorCard,
  MonitorStatus,
  useAgentMonitor,
} from '@/lib/agent-controller/use-agent-monitor';
import type { MapPage, MapReader } from '@/lib/agent-controller/use-knowledge-map';

/** A name for an agent the chat kit doesn't list. */
export const capital = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** The agents of the map: the chat, the specialists, and any other that opened a page. */
export function agentsOf(readers: { id: string }[], specialists: { id: string; name: string }[]) {
  const names = new Map([['chat', 'Chat'], ...specialists.map((s) => [s.id, s.name] as const)]);
  for (const { id } of readers) if (!names.has(id)) names.set(id, capital(id));
  return [...names].map(([id, name]) => ({ id, name }));
}

/** What the avatar shows: the agent's run that has not ended, else how its last one ended. */
export function agentState(
  cards: MonitorCard[],
  agentId: string,
  connected: boolean,
): { status: MonitorStatus; tool?: string } {
  if (!connected) return { status: 'no-signal' };
  const run = runsOf(cards, agentId)[0];
  // A helper has no status of its own: it works while the agent it helps does.
  if (run && run.agentId !== agentId) return { status: 'working' };
  const card =
    run ?? cards.filter((c) => c.agentId === agentId).sort((a, b) => b.since - a.since)[0];
  if (!card) return { status: 'sleeping' };
  return { status: card.status, ...(card.tool ? { tool: card.tool } : {}) };
}

/** Every agent with its status, what it has read, and the page it has open. */
export function useMapAgents(
  readers: MapReader[],
  /** Those an agent may have open. */
  pages: MapPage[],
  monitor: ReturnType<typeof useAgentMonitor>,
): (MapAgent & { openPage?: MapPage })[] {
  const specialists = useSpecialists();
  const byId = new Map(readers.map((r) => [r.id, r]));
  return agentsOf(readers, specialists).map((agent) => {
    const { pages: count = 0, last } = byId.get(agent.id) ?? {};
    const open = openPage(pages, monitor.cards, agent.id);
    return {
      ...agent,
      ...agentState(monitor.cards, agent.id, monitor.connected),
      pages: count,
      ...(last ? { last } : {}),
      ...(open ? { open: open.name, openPage: open } : {}),
    };
  });
}
