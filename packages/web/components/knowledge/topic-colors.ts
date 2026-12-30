// The colors of the knowledge map's topics (bead mastra-chat-kit-m7r.9), by the number
// `topicColors` gives a topic. Each class sets two variables: `--topic` for marks and
// surfaces (at least 3:1 on the page), and `--topic-text` for words (4.5:1).

const CLASSES = [
  '[--topic:#e4572e] [--topic-text:#b93a14] dark:[--topic:#ff7a52] dark:[--topic-text:#ff9676]',
  '[--topic:#0f9d6b] [--topic-text:#0a7450] dark:[--topic:#34d399] dark:[--topic-text:#5fe0b0]',
  '[--topic:#d9418f] [--topic-text:#b02871] dark:[--topic:#f472b6] dark:[--topic-text:#f79ccb]',
  '[--topic:#c27c00] [--topic-text:#8a5800] dark:[--topic:#fbbf24] dark:[--topic-text:#fccf5c]',
  '[--topic:#4169e8] [--topic-text:#2c50c6] dark:[--topic:#7b9bff] dark:[--topic-text:#a0b7ff]',
  '[--topic:#0a8cac] [--topic-text:#066a83] dark:[--topic:#38c6e8] dark:[--topic-text:#74d9f1]',
  '[--topic:#94704f] [--topic-text:#75553a] dark:[--topic:#c9a27c] dark:[--topic-text:#dabb9b]',
  '[--topic:#8b46d9] [--topic-text:#7228bd] dark:[--topic:#c084fc] dark:[--topic-text:#d3a8ff]',
  '[--topic:#6b8e00] [--topic-text:#4f6a00] dark:[--topic:#b4e03c] dark:[--topic-text:#c9ee6a]',
] as const;
const NONE =
  '[--topic:#7a808b] [--topic-text:#5a5f69] dark:[--topic:#a3a8b3] dark:[--topic-text:#bfc3cb]';

export const topicClass = (color: number): string => CLASSES[color] ?? NONE;
