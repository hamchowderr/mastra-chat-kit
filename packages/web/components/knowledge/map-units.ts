// Who stands around the knowledge map (bead mastra-chat-kit-m7r.14): agents, or groups of them
// when there are more than it has places for. No drawing.

import type { Group } from '@/lib/agent-controller/knowledge-view';
import type { MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';

export type MapAgent = {
  id: string;
  name: string;
  status: MonitorStatus;
  tool?: string;
  /** How many pages it has read, and epoch ms of the last read. */
  pages: number;
  last?: number;
  /** The name of the page it has open. */
  open?: string;
};

export const pagesText = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? 'page' : 'pages'}`;

/** `label` is written below it, with `count` after it. */
export type Unit = { id: string; name: string; label: string; count?: number } & (
  | { kind: 'agent'; agent: MapAgent }
  | { kind: 'group'; group: Group; count: number; reading: number }
  /** Turns to the next agents of a group too large for the map. */
  | { kind: 'next'; left: number }
);

export const agentUnit = (agent: MapAgent): Unit => ({
  id: agent.id,
  kind: 'agent',
  name: agent.name,
  label: agent.name,
  agent,
});

/** `small`: for a phone, where all of them being agents goes without saying. */
export const groupUnit = (group: Group, agents: MapAgent[], small: boolean): Unit => ({
  id: group.id,
  kind: 'group',
  name: group.name,
  label: small ? group.name.replace(/ agents$/, '') : group.name,
  count: group.members.length,
  group,
  reading: agents.filter((a) => a.open && group.members.includes(a.id)).length,
});

/** The part of a group that stands around the map, from its member `first` on. */
export function turnOf(members: MapAgent[], first: number, most: number): Unit[] {
  if (members.length <= most) return members.map(agentUnit);
  const shown = members.slice(first, first + most - 1);
  return [
    ...shown.map(agentUnit),
    { id: 'next', kind: 'next', name: 'Next', label: 'Next', left: members.length - shown.length },
  ];
}
