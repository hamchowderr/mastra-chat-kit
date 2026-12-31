import type { MemoryStorage } from '@mastra/core/storage';

/**
 * Agent seats: a number per agent, saved the first time the agent is seen. The web app turns
 * it into a shape and a color (components/monitor/agent-face.tsx), so no two of the first 144
 * agents look alike, and adding or removing one never changes another's look.
 *
 * Kept in the metadata of one Mastra resource, so it works on any storage Mastra has.
 */
export const SEATS_RESOURCE_ID = 'chat-kit:agent-seats';

/** The kit's own agents, whose seats the web app knows without asking. Never reorder. */
const KIT_AGENTS = ['chat', 'code', 'research', 'writer', 'review', 'data'];

type Store = Pick<MemoryStorage, 'getResourceById' | 'updateResource'>;

/** The saved seats, with a new one for each agent that has none. */
export async function seatAgents(
  store: Store,
  agentIds: readonly string[],
): Promise<Record<string, number>> {
  const saved = (await store.getResourceById({ resourceId: SEATS_RESOURCE_ID }))?.metadata?.seats;
  const seats: Record<string, number> = {
    ...(saved as Record<string, number> | undefined),
    ...Object.fromEntries(KIT_AGENTS.map((id, seat) => [id, seat])),
  };
  let next = Math.max(...Object.values(seats)) + 1;
  const fresh = [...new Set(agentIds)].filter((id) => !Object.hasOwn(seats, id));
  if (!fresh.length) return seats;
  for (const id of fresh) seats[id] = next++;
  await store.updateResource({ resourceId: SEATS_RESOURCE_ID, metadata: { seats } });
  return seats;
}

/** Reads and saves once, on the first request; after a failure the next request tries again. */
export function createAgentSeats(
  getStore: () => Promise<Store | undefined>,
  agentIds: readonly string[],
): () => Promise<Record<string, number>> {
  let seats: Promise<Record<string, number>> | undefined;
  return () => {
    seats ??= getStore()
      .then((store) => (store ? seatAgents(store, agentIds) : {}))
      .catch((error: unknown) => {
        seats = undefined;
        throw error;
      });
    return seats;
  };
}
