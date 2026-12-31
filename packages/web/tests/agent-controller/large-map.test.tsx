import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stepBack } from '@/components/knowledge/use-map-steps';
import { fakeFeeds, ids, lead, mark, openMap, page } from './map-harness';

// The knowledge page with more agents and pages than it has room for: 200 agents, 20 topics of 60
// pages. The agents of topic t read only its pages, so each topic makes a group of ten. The chat
// is there as well, and has read nothing.
const TOPICS = Array.from({ length: 20 }, (_, t) => `area${String(t).padStart(2, '0')}`);
const PAGES = TOPICS.flatMap((topicId, t) =>
  Array.from({ length: 60 }, (_, i) =>
    page(i === 0 ? topicId : `${topicId}-${i}`, {
      topicId,
      updatedBy: 'agent:agent0',
      opens: { [`agent${t * 10 + (i % 10)}`]: { count: 60 - i, last: 1 } },
    }),
  ),
);
const around = () =>
  [...document.querySelectorAll('[data-unit-id]')].map((el) => el.getAttribute('data-unit-id'));
const unit = (id: string) => document.querySelector(`[data-unit-id="${id}"]`) as HTMLElement;
const goBack = () => fireEvent.keyDown(window, { key: 'Escape' });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('a map with 200 agents', () => {
  beforeEach(() => {
    fakeFeeds();
    openMap(PAGES);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('stays within what fits: topics in the middle, groups around them', () => {
    expect(ids()).toEqual(TOPICS.map((t) => `t:${t}`));
    expect(around()).toHaveLength(12);
    expect(lead()).toHaveTextContent(
      '1,200 pages in 20 topics. 201 agents, grouped by the topic they read most.',
    );
    expect(mark('area00')).toHaveAccessibleName(/60 pages\. Read most by area00 agents/);
  });

  it('opens a topic, with a list for the pages that do not fit, and goes back step by step', () => {
    fireEvent.click(mark('area03'));
    expect(ids('[data-kind="page"]')).toHaveLength(39);
    expect(lead()).toHaveTextContent('area03 has 60 pages. The map shows the 39 most read.');

    fireEvent.click(document.querySelector('[data-kind="more"]') as HTMLElement);
    const list = screen.getByRole('complementary', { name: 'List: area03' });
    // The first fifty, then the rest: every page can be reached.
    expect(within(list).queryByRole('button', { name: /area03-55/ })).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: /^Show/ }));
    fireEvent.click(within(list).getByRole('button', { name: /area03-55/ }));
    expect(screen.getByRole('complementary', { name: 'Page: area03-55' })).toBeInTheDocument();

    goBack();
    expect(screen.getByRole('complementary', { name: 'List: area03' })).toBeInTheDocument();
    goBack();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(ids('[data-kind="page"]')).toHaveLength(39);
    goBack();
    expect(ids('[data-kind="topic"]')).toHaveLength(20);
  });

  it('opens a group to its agents, and a large one shows them in turns', () => {
    fireEvent.click(unit('g:area02'));
    expect(around().sort()).toEqual(Array.from({ length: 10 }, (_, i) => `agent${20 + i}`).sort());
    goBack();
    expect(around()).toHaveLength(12);

    // The groups that have no place of their own: ninety agents and the chat, eleven at a time.
    fireEvent.click(unit('g:rest'));
    const seen = new Set<string | null>();
    for (let turn = 0; turn < 9; turn++) {
      expect(around()).toHaveLength(turn < 8 ? 12 : 4);
      for (const id of around()) seen.add(id);
      fireEvent.click(unit('next'));
    }
    seen.delete('next');
    expect(seen.size).toBe(91);
    expect(around()).toHaveLength(12);
  });

  it('finds any agent by name', () => {
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find an agent' }), {
      target: { value: 'agent199' },
    });
    const agents = screen.getByRole('navigation', { name: 'Agents' });
    fireEvent.click(within(agents).getByRole('button', { name: /agent199/i }));
    expect(lead()).toHaveTextContent('has read 6 pages');
    expect(around()).toContain('agent199');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find an agent' }), {
      target: { value: 'nobody' },
    });
    expect(screen.getByText('No agent has that name.')).toBeInTheDocument();
  });

  it('closes a topic and a group by their tags', () => {
    fireEvent.click(unit('g:area02'));
    fireEvent.click(document.querySelector('[data-mark-id="t:area02"]') as HTMLElement);
    click('Close area02 agents');
    expect(around()).toHaveLength(12);
    click('Close area02');
    expect(ids('[data-kind="topic"]')).toHaveLength(20);
  });
});

describe('stepBack', () => {
  it('goes one step out: page, list, agent, topic, group', () => {
    const steps = [];
    let now = {
      groupId: 'g:a',
      first: 11,
      topicId: 'a',
      agentId: 'x',
      list: 'more' as const,
      pageId: 'p',
    } as Parameters<typeof stepBack>[0];
    while (Object.keys(now).length > 1) {
      now = stepBack(now);
      steps.push(Object.keys(now).sort().join(' '));
    }
    expect(steps).toEqual([
      'agentId first groupId list topicId',
      'agentId first groupId topicId',
      'first groupId topicId',
      'first groupId',
      'first',
    ]);
  });
});
