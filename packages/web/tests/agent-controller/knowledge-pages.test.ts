import { describe, expect, it } from 'vitest';
import { pageIdOf, withPageLinks, writerOf } from '@/lib/agent-controller/knowledge-pages';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

const page = (id: string, over: Partial<MapPage> = {}): MapPage => ({
  id,
  name: id,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'host',
  notes: 0,
  opens: {},
  ...over,
});
const PAGES = [
  page('1', { name: 'Refunds', path: 'policies/refund' }),
  page('2', { name: 'Test refunds', path: 'policies/refund', test: true }),
];

describe('knowledge pages', () => {
  it('tells agents, people and folders apart', () => {
    expect(writerOf('agent:as:odd')).toEqual({ kind: 'agent', id: 'as:odd' });
    expect(writerOf('user:me').kind).toBe('person');
    expect(writerOf('sync:folder').kind).toBe('source');
    expect(writerOf('host').kind).toBe('source');
  });

  it("turns Mastra's page links into links to the pages on the map", () => {
    const text = 'See [[org:x#policies/refund]] or [[org:x#policies/refund|the rule]].';
    expect(withPageLinks(text, PAGES)).toBe('See [Refunds](#page=1) or [the rule](#page=1).');
    // A page that has more than one of the same path links within its own scope.
    expect(withPageLinks('[[t#policies/refund]]', PAGES, PAGES[1])).toBe('[Test refunds](#page=2)');
    expect(pageIdOf('#page=a%2Fb')).toBe('a/b');
    expect(pageIdOf('#notes')).toBeUndefined();
  });

  it('leaves code alone, and a link to a missing page as text', () => {
    expect(withPageLinks('`[[org:x#policies/refund]]` [[gone]]', PAGES)).toBe(
      '`[[org:x#policies/refund]]` gone',
    );
    expect(withPageLinks('```\n[[org:x#policies/refund]]\n```', PAGES)).toBe(
      '```\n[[org:x#policies/refund]]\n```',
    );
  });
});
