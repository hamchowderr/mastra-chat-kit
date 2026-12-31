'use client';

import { useMemo } from 'react';
import type { Unit } from '@/components/knowledge/map-units';
import type { Mark, PageView } from '@/lib/agent-controller/knowledge-view';

/**
 * What stands out on the map: what is pointed at, else the open page, what was found, what was
 * asked for. Where the map has only the pages asked for, all of them do.
 */
export function useMapLight({
  marks,
  units,
  asked,
  whole,
  pointed,
  selectedId,
  linked,
  found,
}: {
  marks: Mark[];
  units: Unit[];
  asked: PageView | undefined;
  whole: boolean;
  /** The agent or group under the pointer or with the focus. */
  pointed: string | undefined;
  selectedId: string | undefined;
  linked: ReadonlySet<string>;
  found: ReadonlySet<string> | undefined;
}) {
  const onMap = selectedId !== undefined && marks.some((m) => m.id === selectedId);
  const { agentId, withId } = asked?.scope ?? {};
  const one = units.some((u) => u.id === pointed) ? pointed : undefined;
  const quiet = onMap || found || !whole;
  const only = useMemo((): ReadonlySet<string> | undefined => {
    if (one !== undefined) return new Set([one]);
    if (quiet || agentId === undefined) return undefined;
    return new Set(withId === undefined ? [agentId] : [agentId, withId]);
  }, [one, quiet, agentId, withId]);

  const lit = useMemo((): ReadonlySet<string> | undefined => {
    if (one !== undefined) return new Set(marks.filter((m) => m.reads[one]).map((m) => m.id));
    if (selectedId && onMap) return new Set([selectedId, ...linked]);
    if (found) return found;
    if (!whole || !asked || asked.total === marks.length) return undefined;
    return new Set(asked.pages.map((p) => p.id));
  }, [one, marks, selectedId, onMap, linked, found, whole, asked]);
  return { only, lit };
}
