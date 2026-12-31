import { describe, expect, it } from 'vitest';
import {
  type Group,
  groupQuery,
  groupsOf,
  type Mark,
  marksOf,
  queryOf,
  REST,
  viewOf,
} from '@/lib/agent-controller/knowledge-view';
import type { MapPage, MapReader } from '@/lib/agent-controller/use-knowledge-map';
import { page } from './map-harness';
import { totalsOf } from './map-start';

const NOW = 1_000_000_000_000;
const reads = (counts: Record<string, number>): MapPage['opens'] =>
  Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, { count, last: NOW }]));

const PAGES = [
  page('tax', { topicId: 'money', opens: reads({ ana: 5, ben: 1 }) }),
  page('fees', { topicId: 'money', opens: reads({ ana: 2 }) }),
  page('van', { topicId: 'trips', opens: reads({ ben: 9 }) }),
  page('loose', { updatedAt: NOW }),
];
const ALL = { pages: PAGES, links: [], topics: totalsOf(PAGES).topics };
const ids = (pages: MapPage[]) => pages.map((p) => p.id);

describe('viewOf', () => {
  it('has the pages of an agent, a topic or both, by how much the agent read them', () => {
    expect(ids(viewOf(ALL, {}, NOW).pages)).toEqual(['van', 'tax', 'fees', 'loose']);
    expect(ids(viewOf(ALL, { agentId: 'ben' }, NOW).pages)).toEqual(['van', 'tax']);
    expect(ids(viewOf(ALL, { agentId: 'ben', topicId: 'money' }, NOW).pages)).toEqual(['tax']);
    expect(ids(viewOf(ALL, { topicId: '' }, NOW).pages)).toEqual(['loose']);
  });

  it("counts the topics and readers of those pages, not the whole map's", () => {
    const view = viewOf(ALL, { topicId: 'money' }, NOW);
    expect(view.total).toBe(2);
    expect(view.topics.map(({ id, pages, reads }) => [id, pages, reads])).toEqual([
      ['money', 2, 8],
    ]);
    expect(view.agents).toEqual([
      { id: 'ana', pages: 2 },
      { id: 'ben', pages: 1 },
    ]);
  });

  it("has what a group's members read", () => {
    const group = { id: 'g:trips', members: ['ben'], query: { group: 'trips' } };
    expect(ids(viewOf(ALL, { group }, NOW).pages)).toEqual(['van', 'tax']);
  });
});

describe('queryOf', () => {
  it('asks the server for the same pages', () => {
    const group = { id: REST, members: [], query: groupQuery(REST, 12) };
    expect(queryOf({}, NOW)).toBe('');
    expect(queryOf({ agentId: 'a b', topicId: '' }, NOW)).toBe('agent=a+b&topic=');
    expect(queryOf({ group, filters: { writtenBy: 'people', days: 7 } }, NOW)).toBe(
      `groupsAfter=11&by=people&since=${NOW - 7 * 86_400_000}`,
    );
  });
});

const reader = (id: string, topicId: string, count = 1): MapReader => ({
  id,
  topicId,
  count,
  pages: 1,
  last: 1,
});

describe('groupsOf', () => {
  const topics = [
    { id: 'a', name: 'Alpha' },
    { id: 'b', name: 'Beta' },
  ];

  it('gathers agents by the topic they read most, the largest group first', () => {
    const readers = [reader('x', 'b'), reader('y', 'a', 1), reader('z', 'a', 4)];
    expect(
      groupsOf(['x', 'y', 'z', 'idle'], readers, topics, 12).map((g) => [g.name, g.members]),
    ).toEqual([
      ['Alpha agents', ['z', 'y']],
      ['Beta agents', ['x']],
      ['New agents', ['idle']],
    ]);
  });

  it('puts every agent in one group, and never makes more than fit', () => {
    const readers = Array.from({ length: 200 }, (_, i) => reader(`r${i}`, `t${i % 30}`));
    const agents = [...readers.map((r) => r.id), 'idle'];
    for (const most of [6, 8, 12]) {
      const groups = groupsOf(agents, readers, topics, most);
      expect(groups).toHaveLength(most);
      expect(groups.flatMap((g) => g.members).sort()).toEqual([...agents].sort());
      expect(groups.at(-1)).toMatchObject({ rest: true, query: { groupsAfter: most - 1 } });
    }
  });
});

describe('marksOf', () => {
  const many = (count: number, topicOf: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => page(`p${i}`, { topicId: topicOf(i) }));
  const most = { pages: 10, topics: 5 };
  const marks = (pages: MapPage[], topicId?: string) =>
    marksOf(
      viewOf(
        { pages, links: [], topics: totalsOf(pages).topics },
        topicId === undefined ? {} : { topicId },
        NOW,
      ),
      new Map(),
      undefined,
      most,
    );
  const kinds = (list: Mark[]) => list.map((m) => m.kind);

  it('draws each page while they fit', () => {
    expect(kinds(marks(many(10, () => 'a')).marks)).toEqual(Array(10).fill('page'));
  });

  it('draws topics when they do not, and the last mark stands for the rest', () => {
    expect(kinds(marks(many(11, (i) => `t${i % 2}`)).marks)).toEqual(['topic', 'topic']);
    const { marks: shown, left } = marks(many(40, (i) => `t${i % 8}`));
    expect(kinds(shown)).toEqual(['topic', 'topic', 'topic', 'topic', 'more']);
    expect(shown.at(-1)).toMatchObject({ of: 'topics', count: 4 });
    expect(left).toHaveLength(4);
  });

  it('draws the most read pages of an opened topic, never topics again', () => {
    const { marks: shown } = marks(
      many(40, (i) => `t${i % 2}`),
      't1',
    );
    expect(kinds(shown)).toEqual([...Array(9).fill('page'), 'more']);
    expect(shown.at(-1)).toMatchObject({ of: 'pages', count: 11 });
  });

  it("shares a topic by the server's count per group, thin shares to the others", () => {
    const groups: Group[] = ['a', 'b'].map((id) => ({
      id: `g:${id}`,
      name: id,
      members: [],
      query: { group: id },
    }));
    const topic = {
      id: 'a',
      name: 'Alpha',
      createdAt: 1,
      pages: 50,
      reads: 100,
      groups: { a: 60, b: 2, far: 30 },
    };
    const view = { ...viewOf({ pages: [], links: [], topics: [] }, {}, NOW), total: 50 };
    const of = (t: typeof topic) =>
      marksOf({ ...view, topics: [t] }, new Map(), groups, most).marks[0];
    expect(of(topic)).toMatchObject({ reads: { 'g:a': 60 }, others: 40 });
    // The largest share stays, however thin.
    expect(of({ ...topic, groups: { a: 0, b: 2, far: 0 } })).toMatchObject({
      reads: { 'g:b': 2 },
      others: 98,
    });
  });
});
