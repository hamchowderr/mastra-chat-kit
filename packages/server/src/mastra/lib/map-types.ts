/** A conversation of the signed-in user's. */
export type MapThread = { id: string; title: string };

// What the knowledge map's routes answer (lib/knowledge-map.ts). The web app has the same
// shapes in lib/agent-controller/use-knowledge-map.ts and use-page-details.ts.

/** One agent's opens of a page. `last` is epoch ms. */
export type MapOpens = { last: number; count: number };

export type MapPage = {
  id: string;
  name: string;
  description?: string;
  /** The page's address inside its scope (`guides/memory`), when every step has a key. */
  path?: string;
  /** The top page this one belongs under; a topic is its own. Missing: no topic yet. */
  topicId?: string;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  /** Who made the last change: `agent:<id>`, `user:<id>`, `sync:<source>` or `host`. */
  updatedBy: string;
  notes: number;
  /** By agent id. */
  opens: Record<string, MapOpens>;
  /** The signed-in user's own page, not a shared one. */
  own?: true;
  /** Made up (KNOWLEDGE_TEST_DATA). */
  test?: true;
};

/** A link in a page's text, or in a note on it. */
export type MapLink = { from: string; to: string; kind: 'body' | 'note' };

export type MapTopic = {
  /** The top page's id; empty for the pages without a topic. */
  id: string;
  name: string;
  createdAt: number;
  /** How many pages it has, its own included. */
  pages: number;
  /** How often its pages were read in all. */
  reads: number;
  /** The agents that read it most, by agent id. Missing where there are too many topics. */
  readers?: Record<string, MapOpens>;
  /** Reads by groups of agents: those that read the same topic most, by that topic's id. */
  groups?: Record<string, number>;
  own?: true;
  test?: true;
};

export type MapReader = {
  /** The agent's id. */
  id: string;
  /** How many pages it has read, how often in all, and when last. */
  pages: number;
  count: number;
  last: number;
  /** The topic it reads most. */
  topicId: string;
};

/** The map without its pages: small, however many pages there are. */
export type MapTotals = {
  pages: number;
  /** How many of them are made up. */
  test: number;
  /** Most pages first. */
  topics: MapTopic[];
  /** Most reads first. */
  agents: MapReader[];
};

/** What the map starts with. Its pages and links are there when the whole map is small enough. */
export type MapStart = {
  totals: MapTotals;
  pages?: MapPage[];
  links?: MapLink[];
};

/**
 * What a page can stand out by: changed since an agent read it, read by three or more, by only
 * one, or by nobody.
 */
export type MapLook = 'behind' | 'shared' | 'one' | 'nobody';

/** How many pages of each topic the table's columns have read, by an agent's or group's id. */
export type MapTable = {
  /** Most pages first. */
  rows: { topicId: string; name: string; pages: number; by: Record<string, number> }[];
};

/** Some pages of a large map, and what is in all of those asked for. */
export type MapPageList = {
  /** Most read first. */
  pages: MapPage[];
  /** How many there are in all. */
  total: number;
  /** The links between these pages. */
  links: MapLink[];
  /** The topics of all of them; left out when one topic's were asked for. */
  topics?: MapTopic[];
  /** The agents that read the most of them. */
  agents: MapReader[];
  /** How many there are of each, whichever one was asked for. */
  looks: Record<MapLook, number>;
};

/** What a search of the map found. */
export type MapFound = {
  /** The pages with every word in their name, text or notes: by name first, then most read. */
  matches: { id: string; name: string }[];
  /** Pages without the words that are near in meaning, the nearest first. */
  related: { id: string; name: string }[];
  /** There are too many pages with the words to look through all. */
  more?: true;
};

/** What changed. */
export type KnowledgeMapUpdate = {
  /** New and changed pages, whole. */
  pages: MapPage[];
  removed: string[];
  /** Every link that now goes out from the pages in `of`. */
  links?: { of: string[]; links: MapLink[] };
  /** The counts, the topics and agents that changed, and the ids of those that are gone. */
  totals?: MapTotals & { gone: { topics: string[]; agents: string[] } };
};

export type MapNote = {
  id: string;
  text: string;
  by: string;
  at: number;
  thread?: MapThread;
};

export type MapPageDetails = {
  page: MapPage & { body: string; version: number };
  notes: MapNote[];
  /** Notes on other pages that mention this one. */
  mentions: (MapNote & { pageId: string })[];
  linksTo: string[];
  /** The most read ones, when there are many. */
  linkedFrom: string[];
  linkedFromTotal: number;
  /** The pages named above, for a map that has not loaded them. */
  related: MapPage[];
  /** Newest first. */
  changes: { id: string; action: string; by: string; at: number; thread?: MapThread }[];
  /** Newest first. */
  opens: { agentId: string; at: number; thread?: MapThread }[];
};
