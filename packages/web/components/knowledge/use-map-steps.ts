'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** What is open on the knowledge map, each inside the one before it. */
type Steps = {
  groupId?: string;
  /** The first agent of a large group that stands around the map. */
  first: number;
  topicId?: string;
  agentId?: string;
  /** The list of what the map has no room for. */
  list?: true;
  pageId?: string;
};

/** One step out: the page, the list, the agent, the topic, then the group. */
export function stepBack({ pageId, list, agentId, topicId, groupId, first }: Steps): Steps {
  const group = groupId === undefined ? {} : { groupId };
  const topic = topicId === undefined ? {} : { topicId };
  const agent = agentId === undefined ? {} : { agentId };
  if (pageId !== undefined) {
    return { ...group, first, ...topic, ...agent, ...(list ? { list } : {}) };
  }
  if (list) return { ...group, first, ...topic, ...agent };
  if (agentId !== undefined) return { ...group, first, ...topic };
  if (topicId !== undefined) return { ...group, first };
  return { first: 0 };
}

const typing = (el: EventTarget | null) =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.value !== '');

/**
 * What is open on the map (bead mastra-chat-kit-m7r.14), and the way back: Escape goes one step
 * out, unless it closes something else or clears a field.
 */
export function useMapSteps() {
  const [steps, setSteps] = useState<Steps>({ first: 0 });
  /** Where the focus goes once it is drawn, when what had it is gone. */
  const focus = useRef<string>(undefined);

  const back = useCallback(
    () =>
      setSteps((now) => {
        const { pageId, topicId, groupId, agentId, list } = now;
        focus.current =
          pageId ??
          (list ? 'more' : agentId ? undefined : topicId !== undefined ? `t:${topicId}` : groupId);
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
    const mark =
      map?.querySelector<HTMLElement>(`[data-mark-id="${CSS.escape(focus.current)}"]`) ??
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
      setSteps(({ pageId: _, ...now }) => (pageId === undefined ? now : { ...now, pageId })),
    /** The same agent again: no longer that one. Without an id: everyone, and the whole map. */
    pickAgent: (agentId: string | undefined) =>
      setSteps(({ groupId, first, topicId, agentId: before }) =>
        agentId === undefined
          ? { first: 0 }
          : {
              ...(groupId === undefined ? {} : { groupId }),
              ...(topicId === undefined ? {} : { topicId }),
              first,
              ...(agentId === before ? {} : { agentId }),
            },
      ),
    openGroup: (groupId: string | undefined) =>
      into(({ topicId }) => ({
        ...(groupId === undefined ? {} : { groupId }),
        ...(topicId === undefined ? {} : { topicId }),
        first: 0,
      })),
    showFrom: (first: number) => setSteps((now) => ({ ...now, first })),
    openTopic: (topicId: string | undefined) =>
      into(({ topicId: _, list: _list, pageId: _page, ...now }) =>
        topicId === undefined ? now : { ...now, topicId },
      ),
    openList: () => setSteps(({ pageId: _, ...now }) => ({ ...now, list: true })),
  };
}
