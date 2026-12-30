// Which color each topic has on the knowledge map (bead mastra-chat-kit-m7r.9). No UI: a
// component turns the number into a color.

import type { MapPage } from './use-knowledge-map';

/** Topics take these in turn, so more topics than this share colors. */
export const TOPIC_COLORS = 9;
/** The color of pages without a topic. */
export const NO_TOPIC_COLOR = TOPIC_COLORS;

/**
 * A color number per topic, from every page on the map. The oldest topic takes the first, so
 * a new topic, a filter or another agent never changes a color.
 */
export function topicColors(all: MapPage[]): (topicId: string | undefined) => number {
  const byId = new Map(all.map((p) => [p.id, p]));
  const ids = [...new Set(all.flatMap((p) => p.topicId ?? []))];
  const born = (id: string) => byId.get(id)?.createdAt ?? 0;
  ids.sort((a, b) => born(a) - born(b) || (a < b ? -1 : 1));
  const colors = new Map(ids.map((id, i) => [id, i % TOPIC_COLORS]));
  return (topicId) => colors.get(topicId ?? '') ?? NO_TOPIC_COLOR;
}
