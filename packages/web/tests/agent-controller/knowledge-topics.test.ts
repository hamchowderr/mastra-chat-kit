import { describe, expect, it } from 'vitest';
import { topicClass } from '@/components/knowledge/topic-colors';
import { NO_TOPIC_COLOR, TOPIC_COLORS, topicColors } from '@/lib/agent-controller/knowledge-topics';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

// The colors of the map's topics (bead mastra-chat-kit-m7r.9).

const topic = (id: string, createdAt: number): MapPage => ({
  id,
  name: id,
  topicId: id,
  createdAt,
  updatedAt: 1,
  updatedBy: 'agent:chat',
  notes: 0,
  opens: {},
});

const light = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi = 0, lo = 0] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('topic colors', () => {
  it('differ from each other, and stay when a topic is added', () => {
    const topics = Array.from({ length: TOPIC_COLORS - 1 }, (_, i) => topic(`t${i}`, i));
    const first = topicColors(topics);
    const colors = topics.map((t) => first(t.id));
    expect(new Set([...colors, first(undefined)]).size).toBe(TOPIC_COLORS);
    expect(first(undefined)).toBe(NO_TOPIC_COLOR);
    const later = topicColors([topic('a new one', 99), ...topics]);
    expect(topics.map((t) => later(t.id))).toEqual(colors);
  });

  it('are 3:1 for marks and 4.5:1 for words on the page, in light and dark', () => {
    // --background in app/globals.css.
    const [onLight, onDark] = ['#fcfcfc', '#0c0c0e'];
    const classes = Array.from({ length: TOPIC_COLORS + 1 }, (_, i) => topicClass(i));
    expect(new Set(classes).size).toBe(TOPIC_COLORS + 1);
    for (const all of classes) {
      const color = (start: string) =>
        all
          .split(' ')
          .find((c) => c.startsWith(start))
          ?.match(/#\w{6}/)?.[0] ?? '';
      expect(contrast(color('[--topic:'), onLight)).toBeGreaterThan(3);
      expect(contrast(color('dark:[--topic:'), onDark)).toBeGreaterThan(3);
      expect(contrast(color('[--topic-text:'), onLight)).toBeGreaterThan(4.5);
      expect(contrast(color('dark:[--topic-text:'), onDark)).toBeGreaterThan(4.5);
    }
  });
});
