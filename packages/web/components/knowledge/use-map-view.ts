'use client';

import { useMemo } from 'react';
import {
  agentUnit,
  groupUnit,
  type MapAgent,
  turnOf,
  type Unit,
} from '@/components/knowledge/map-units';
import { useApartLooks } from '@/components/monitor/agent-face';
import { seatOrder } from '@/lib/agent-controller/knowledge-layout';
import { readersOf } from '@/lib/agent-controller/knowledge-readers';
import {
  groupsOf,
  type LIMITS,
  type Mark,
  marksOf,
  type PageView,
  pageMark,
  REST,
  type Scope,
  viewOf,
} from '@/lib/agent-controller/knowledge-view';
import type { KnowledgeMap, MapPage, MapTopic } from '@/lib/agent-controller/use-knowledge-map';

const NOTHING: { marks: Mark[]; left: MapTopic[] } = { marks: [], left: [] };
const byId = (agents: MapAgent[], ids: string[]) =>
  ids.flatMap((id) => agents.find((a) => a.id === id) ?? []);

/**
 * What the map draws for what is open (bead mastra-chat-kit-m7r.14): the marks in the middle,
 * and who stands around them.
 */
export function useMapView({
  map,
  part,
  scope,
  first,
  groupId,
  agents,
  most,
  small,
  now,
  selected,
  linked,
  related,
}: {
  map: KnowledgeMap | undefined;
  /** The part of a large map that is here. */
  part: PageView | undefined;
  /** What was asked for. */
  scope: Scope;
  /** The first agent of a large group that stands around the map. */
  first: number;
  groupId: string | undefined;
  agents: MapAgent[];
  most: (typeof LIMITS)[keyof typeof LIMITS];
  small: boolean;
  now: number;
  /** The open page, the pages linked with it, and those the map has not loaded. */
  selected: MapPage | undefined;
  linked: ReadonlySet<string>;
  related: MapPage[];
}) {
  const totals = map?.totals;
  /** Every page fits: picking an agent dims the others, and takes nothing away. */
  const whole = Boolean(map && !map.large && map.pages.length <= most.pages);
  const crowd = agents.length > most.agents;
  const ids = agents.map((a) => a.id).join('\n');

  const groups = useMemo(
    () =>
      crowd && totals
        ? groupsOf(ids.split('\n'), totals.agents, totals.topics, most.agents)
        : undefined,
    [crowd, totals, ids, most],
  );
  const group = groups?.find((g) => g.id === groupId);

  const { agentId, topicId, filters } = scope;
  const view = useMemo((): PageView | undefined => {
    if (!map || part) return part;
    const all = { pages: map.pages, links: map.links, topics: map.totals.topics };
    const open: Scope = {
      ...(agentId === undefined ? {} : { agentId }),
      ...(topicId === undefined ? {} : { topicId }),
      ...(group && agentId === undefined ? { group } : {}),
    };
    return viewOf(all, { ...(whole ? {} : open), ...(filters ? { filters } : {}) }, now);
  }, [map, part, whole, agentId, topicId, group, filters, now]);

  // What stands around a large map waits for its pages, so the two change together.
  const around = whole ? agentId : view?.scope.agentId;
  const sharing = useMemo(() => {
    if (!crowd || !view || around === undefined) return undefined;
    const by = whole
      ? viewOf({ ...view, topics: [] }, { agentId: around }, now).agents
      : view.agents;
    return [around, ...by.map((a) => a.id).filter((id) => id !== around)];
  }, [crowd, view, around, whole, now]);

  /** A page opened from a list or a link, which has no mark: it brings its linked ones. */
  const alone = useMemo(() => {
    if (!selected || !view || whole) return undefined;
    const shown = marksOf(view, new Map(), undefined, most).marks;
    if (shown.some((m) => m.id === selected.id)) return undefined;
    const known = new Map([...related, ...view.pages].map((p) => [p.id, p]));
    const near = [...linked].flatMap((id) => known.get(id) ?? []);
    return [selected, ...near].slice(0, most.pages);
  }, [selected, view, whole, linked, related, most]);

  const standing: Unit[] = !crowd
    ? agents.map(agentUnit)
    : alone && selected
      ? byId(agents, readersOf(selected).slice(0, most.agents)).map(agentUnit)
      : sharing
        ? byId(agents, sharing.slice(0, most.agents)).map(agentUnit)
        : group
          ? turnOf(byId(agents, group.members), first, most.agents)
          : (groups ?? []).map((g) => groupUnit(g, agents, small));

  const seats = standing.map((u) => u.id).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seats` stands for `standing`
  const unitOf = useMemo(
    () =>
      new Map(
        standing.flatMap((u): [string, string][] =>
          u.kind === 'group'
            ? // The rest read a little of everything: a line to each page would say nothing.
              u.group.id === REST
              ? []
              : u.group.members.map((id) => [id, u.id])
            : u.kind === 'agent'
              ? [[u.id, u.id]]
              : [],
        ),
      ),
    [seats, groups],
  );
  const grouped = standing[0]?.kind === 'group' ? groups : undefined;
  const { marks, left } = useMemo(() => {
    if (alone) return { ...NOTHING, marks: alone.map((p) => pageMark(p, unitOf)) };
    return view ? marksOf(view, unitOf, grouped, most) : NOTHING;
  }, [alone, view, unitOf, grouped, most]);

  // They keep their places while reads come in: only another set of them moves them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `seats` stands for `standing`
  const order = useMemo(
    () => seatOrder(seats ? seats.split('\n').filter((id) => id !== 'next') : [], marks),
    [seats, marks.length > 0],
  );
  const units = [
    ...order.flatMap((id) => standing.find((u) => u.id === id) ?? []),
    ...standing.filter((u) => u.kind === 'next'),
  ];

  // An agent has the look of the group it stands in; the last groups, as one, have none.
  const own = useApartLooks(
    standing
      .filter((u) => u.kind === 'agent' || (u.kind === 'group' && !u.group.rest))
      .map((u) => u.id),
  );
  const looks = new Map(own);
  for (const [agent, unit] of unitOf) {
    const look = own.get(unit);
    if (look) looks.set(agent, look);
  }
  return { view, marks, left, units, unitOf, looks, whole, groups, group };
}
