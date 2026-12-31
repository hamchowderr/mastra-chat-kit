'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Look } from '@/lib/agent-controller/knowledge-compare';

/** What is open on the knowledge map, each inside the one before it. */
type Steps = {
  groupId?: string;
  /** The first agent of a large group that stands around the map. */
  first: number;
  topicId?: string;
  agentId?: string;
  /** Another agent, to see what both have read. */
  withId?: string;
  /** The agent's pages by when it read them. */
  time?: true;
  look?: Look;
  /** The list of what the map has no room for, or of every page it is about. */
  list?: 'more' | 'pages';
  pageId?: string;
};

const INNERMOST = [
  'pageId',
  'list',
  'look',
  'time',
  'withId',
  'agentId',
  'topicId',
  'groupId',
] as const;
const innermost = (steps: Steps) => INNERMOST.find((name) => steps[name] !== undefined);

function without(steps: Steps, ...names: (keyof Steps)[]): Steps {
  const left = { ...steps };
  for (const name of names) delete left[name];
  return left;
}

/** One step out: the page, the list, the filter, the agents, the topic, then the group. */
export function stepBack(steps: Steps): Steps {
  const last = innermost(steps);
  if (!last || last === 'groupId') return { first: 0 };
  return without(steps, last);
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.value !== '');

/**
 * What is open on the map (beads mastra-chat-kit-m7r.14 and .15), and the way back: Escape goes one
 * step out, unless it closes something else or clears a field.
 */
export function useMapSteps() {
  const [steps, setSteps] = useState<Steps>({ first: 0 });
  /** Where the focus goes once it is drawn, when what had it is gone. */
  const focus = useRef<string>(undefined);

  const back = useCallback(
    () =>
      setSteps((now) => {
        const last = innermost(now);
        focus.current =
          last === 'list'
            ? 'more'
            : last === 'topicId'
              ? `t:${now.topicId}`
              : last === 'look' || last === 'time'
                ? undefined
                : last && now[last];
        return stepBack(now);
      }),
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || typing(e.target)) return;
      back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back]);

  // Runs after each drawing: what the focus waits for may load first.
  useEffect(() => {
    if (focus.current === undefined || document.activeElement !== document.body) return;
    const map = document.querySelector('[data-testid="map"]');
    const id = CSS.escape(focus.current);
    const mark =
      map?.querySelector<HTMLElement>(`[data-mark-id="${id}"], [data-unit-id="${id}"]`) ??
      map?.querySelector<HTMLElement>('[data-mark-id][tabindex="0"]');
    if (!mark) return;
    focus.current = undefined;
    mark.focus();
  });

  /** Into something on the map, which takes the place of what is drawn. */
  const into = (next: (now: Steps) => Steps) => {
    focus.current = '';
    setSteps(next);
  };
  return {
    ...steps,
    back,
    selectPage: (pageId: string | undefined) =>
      setSteps((now) => (pageId === undefined ? without(now, 'pageId') : { ...now, pageId })),
    /** The same agent again: no longer that one. Without an id: everyone, and the whole map. */
    pickAgent: (agentId: string | undefined) =>
      setSteps((now) => {
        if (agentId === undefined) return { first: 0 };
        const rest = without(now, 'agentId', 'withId', 'time', 'look', 'list', 'pageId');
        return agentId === now.agentId && now.withId === undefined ? rest : { ...rest, agentId };
      }),
    /** Both agents, side by side. */
    compareWith: (withId: string) =>
      setSteps((now) => ({ ...without(now, 'time', 'look', 'list', 'pageId'), withId })),
    /** Closes the card of the agent, or of both. */
    leaveAgents: () =>
      setSteps((now) => {
        focus.current = now.agentId;
        return without(now, 'agentId', 'withId', 'time', 'look', 'list', 'pageId');
      }),
    showTime: (on: boolean) =>
      setSteps((now) =>
        on
          ? { ...without(now, 'look', 'withId', 'list', 'pageId'), time: true }
          : without(now, 'time'),
      ),
    /** The same one again: all pages. */
    pickLook: (look: Look) =>
      setSteps((now) => {
        const rest = without(now, 'look', 'list', 'pageId', 'time');
        return look === now.look ? rest : { ...rest, look };
      }),
    openGroup: (groupId: string | undefined) =>
      into(({ topicId }) => ({
        ...(groupId === undefined ? {} : { groupId }),
        ...(topicId === undefined ? {} : { topicId }),
        first: 0,
      })),
    showFrom: (first: number) => setSteps((now) => ({ ...now, first })),
    openTopic: (topicId: string | undefined) =>
      into((now) => {
        const rest = without(now, 'topicId', 'list', 'pageId');
        return topicId === undefined ? rest : { ...rest, topicId };
      }),
    openList: () => setSteps((now) => ({ ...without(now, 'pageId'), list: 'more' })),
    /** Every page of a topic. */
    listTopic: (topicId: string) =>
      setSteps((now) => ({ ...without(now, 'pageId'), topicId, list: 'pages' })),
    /** Every page the agents have read, or only those with this look. */
    listAgents: (look?: Look) =>
      setSteps((now) => ({
        ...without(now, 'groupId', 'topicId', 'time', 'look', 'pageId'),
        first: 0,
        ...(look ? { look } : {}),
        list: 'pages',
      })),
  };
}
