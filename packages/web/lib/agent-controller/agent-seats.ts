'use client';

// Each agent's seat: a number the server saves the first time it sees the agent (server
// lib/agent-seats.ts). A look is made from it, so agents keep theirs when others are added.

import { useEffect, useSyncExternalStore } from 'react';

/** The kit's own agents. Their seats never change, so their faces need no request. */
const KIT_SEATS: Record<string, number> = {
  chat: 0,
  code: 1,
  research: 2,
  writer: 3,
  review: 4,
  data: 5,
};

let saved: Record<string, number> = {};
let asked = false;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Asks once per page; after a failure, the next unknown agent on screen asks again. */
async function load() {
  if (asked) return;
  asked = true;
  try {
    const res = await fetch('/api/agent-controller/agent-seats');
    if (!res.ok) throw new Error(`agent seats: ${res.status}`);
    const { seats } = (await res.json()) as { seats?: Record<string, number> };
    saved = seats ?? {};
    for (const listener of listeners) listener();
  } catch {
    asked = false;
  }
}

/** An agent's seat, undefined while it isn't known (or the server doesn't keep seats). */
export function useAgentSeat(agentId: string): number | undefined {
  const own = KIT_SEATS[agentId];
  const seat = useSyncExternalStore(
    subscribe,
    () => saved[agentId],
    () => undefined,
  );
  useEffect(() => {
    if (own === undefined) void load();
  }, [own]);
  return own ?? seat;
}

/** The seats of several agents, in their order. */
export function useAgentSeats(agentIds: string[]): (number | undefined)[] {
  const all = useSyncExternalStore(
    subscribe,
    () => saved,
    () => saved,
  );
  const unknown = agentIds.some((id) => KIT_SEATS[id] === undefined);
  useEffect(() => {
    if (unknown) void load();
  }, [unknown]);
  return agentIds.map((id) => KIT_SEATS[id] ?? all[id]);
}
