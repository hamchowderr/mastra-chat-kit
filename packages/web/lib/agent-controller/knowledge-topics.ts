// Which color each topic has on the knowledge map (bead mastra-chat-kit-m7r.9). No UI: a
// component turns the number into a color.

import type { MapTopic } from './use-knowledge-map';

/** Topics take these in turn, so more topics than this share colors. */
export const TOPIC_COLORS = 9;
/** The color of pages without a topic. */
export const NO_TOPIC_COLOR = TOPIC_COLORS;

/**
 * A color number per topic. The oldest topic takes the first, so a new topic, a filter or
 * another agent never changes a color.
 */
export function topicColors(
  topics: Pick<MapTopic, 'id' | 'createdAt'>[],
): (topicId: string | undefined) => number {
  const oldest = topics
    .filter((t) => t.id)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const colors = new Map(oldest.map((t, i) => [t.id, i % TOPIC_COLORS]));
  return (topicId) => colors.get(topicId ?? '') ?? NO_TOPIC_COLOR;
}
