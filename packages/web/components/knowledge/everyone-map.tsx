'use client';

import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { between, GLIDE, Land, Line, UnitButton } from '@/components/knowledge/map-agents';
import { MarkButton, MarkCard } from '@/components/knowledge/map-marks';
import type { Unit } from '@/components/knowledge/map-units';
import { type LayoutPage, layoutMap, sizeOf } from '@/lib/agent-controller/knowledge-layout';
import { placeNames } from '@/lib/agent-controller/knowledge-names';
import { layoutRings, ringOf } from '@/lib/agent-controller/knowledge-rings';
import type { Mark } from '@/lib/agent-controller/knowledge-view';
import { cn } from '@/lib/utils';

// In the component, as the avatar's motion is.
const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  .open-line[data-moving] { animation: open-line 1.1s linear infinite }
}
@keyframes open-line { to { stroke-dashoffset: -20 } }
`;
/** The drawing's size, live. Before there is one (and in tests) a laptop's. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1100, height: 560 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    // After the first places are drawn.
    const ready = setTimeout(() => {
      el.dataset.ready = '';
    }, 100);
    return () => {
      observer.disconnect();
      clearTimeout(ready);
    };
  }, []);
  return { ref, ...size };
}

/** Arrow keys move the focus within a group of buttons, which is one Tab stop. */
function onArrows(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const all = [...e.currentTarget.querySelectorAll('button')];
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  all[(at + step + all.length) % all.length]?.focus();
}

const readsOf = ({ reads, others }: Mark) =>
  Object.values(reads).reduce((sum, count) => sum + count, others);

/** Topics by their number of pages, between a smallest and a largest size. */
function sizes(marks: Mark[], small: boolean): LayoutPage[] {
  const most = Math.max(1, ...marks.map((m) => (m.kind === 'topic' ? m.pages : 1)));
  const scale = small ? 0.62 : 1;
  return marks.map((mark): LayoutPage => {
    const { id, reads, others } = mark;
    if (mark.kind === 'page') return { id, reads, others };
    const r = mark.kind === 'topic' ? 27 + 25 * Math.sqrt(mark.pages / most) : 27;
    return { id, reads, others, topic: { r: r * scale, name: mark.name } };
  });
}

/** The pages of one agent by when it read them, the last read first. */
const byTime = (marks: Mark[], agentId: string, now: number, small: boolean) =>
  marks
    .map((mark) => ({ mark, last: mark.kind === 'page' ? mark.page.opens[agentId]?.last : 0 }))
    .sort((a, b) => (b.last ?? 0) - (a.last ?? 0))
    .map(({ mark, last = 0 }) => ({
      id: mark.id,
      r: sizeOf(readsOf(mark)) * (small ? 0.72 : 1),
      ring: ringOf(last, now),
    }));

/** A group's land goes only where it reads a good part, or every topic would have them all. */
const landsOn = (unitId: string, mark: Mark | undefined) => {
  const reads = mark?.reads[unitId] ?? 0;
  return reads > 0 && mark !== undefined && (mark.kind === 'page' || reads > readsOf(mark) * 0.18);
};

/**
 * One map with every agent (beads mastra-chat-kit-m7r.13 and .14): the agents, or groups of
 * them, stand around it. Each page is a pie of those that read it, sized by reads and nearest
 * those that read it most; each topic a ring of them, sized by its pages. Pages nobody reads
 * lie along the bottom, and a dot marks a page changed since a read. With `time`, one agent
 * stands in the middle of its pages, the last read nearest (bead mastra-chat-kit-m7r.15).
 */
export function EveryoneMap({
  units,
  marks,
  open,
  small,
  time,
  lit,
  only,
  picked,
  selectedId,
  linked,
  found,
  still,
  describe,
  onOpen,
  onUnit,
  onPoint,
}: {
  /** In the order they stand in. */
  units: Unit[];
  marks: Mark[];
  /** What the agents have open now. */
  open: { unitId: string; markId: string }[];
  /** Drawn for a phone. */
  small: boolean;
  /** Now, epoch ms, when the pages lie by time. */
  time: number | undefined;
  /** The marks that stand out; missing when all do. */
  lit: ReadonlySet<string> | undefined;
  /** The agents or groups whose shares are in color. */
  only: ReadonlySet<string> | undefined;
  /** The one or two agents that are picked. */
  picked: string[];
  selectedId: string | undefined;
  /** The pages linked with the selected one. */
  linked: ReadonlySet<string>;
  found: ReadonlySet<string> | undefined;
  still: boolean;
  describe: (mark: Mark) => string[];
  onOpen: (mark: Mark) => void;
  onUnit: (unit: Unit) => void;
  /** The agent or group under the pointer or with the focus. */
  onPoint: (unitId: string | undefined) => void;
}) {
  const { ref, width, height } = useSize();
  const [nearId, setNearId] = useState<string>();
  const seats = units.map((u) => `${u.id} ${u.label} ${u.count ?? ''}`).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: a status change moves nothing
  const layout = useMemo(() => {
    const [one] = units;
    if (time !== undefined && one) {
      const pages = byTime(marks, one.id, time, small);
      return layoutRings(width, height, { id: one.id, name: one.label }, pages, small);
    }
    return layoutMap(
      width,
      height,
      units.map(({ id, label, count }) => ({
        id,
        name: label,
        ...(count === undefined ? {} : { count }),
      })),
      sizes(marks, small),
      small,
    );
  }, [seats, marks, width, height, small, time]);
  const { rings = [] } = layout;

  const byId = useMemo(() => new Map(marks.map((m) => [m.id, m])), [marks]);
  const placeOf = useMemo(() => new Map(layout.pages.map((m) => [m.id, m])), [layout]);
  // Pointing at an agent moves no name: names make room only for what stays.
  const wanted = selectedId || found ? lit : undefined;
  const names = useMemo(() => {
    const weight = (mark: Mark) =>
      mark.kind === 'page' ? readsOf(mark) : 1e9 + (mark.kind === 'topic' ? mark.pages : 0);
    const named = layout.pages
      .flatMap((place) => {
        const mark = byId.get(place.id);
        return mark && (!wanted || wanted.has(place.id)) ? [{ ...place, mark }] : [];
      })
      .sort((a, b) => weight(b.mark) - weight(a.mark) || (a.id < b.id ? -1 : 1))
      .map(({ mark, ...place }) => ({ ...place, name: mark.name, below: mark.kind !== 'page' }));
    return placeNames(
      named,
      [...layout.pages, ...layout.agents.map(({ x, y, r }) => ({ x, y, r: r + 4 }))],
      [
        ...layout.agents.map((a) => a.labelBox),
        ...(layout.rings ?? []).map((ring) => ring.box),
        ...(layout.shelf ? [layout.shelf.box] : []),
      ],
      (box) => box.left >= 2 && box.right <= width - 2 && box.top >= 0 && box.bottom <= height,
    );
  }, [layout, byId, wanted, width, height]);

  const selected = selectedId ? placeOf.get(selectedId) : undefined;
  const selectedMark = selected && byId.get(selected.id);
  const near = nearId === selectedId ? undefined : placeOf.get(nearId ?? '');
  const nearMark = byId.get(nearId ?? '');
  const unitLit = (id: string) =>
    only ? only.has(id) : selectedMark ? Boolean(selectedMark.reads[id]) : true;
  const inOrder = [...layout.pages].sort((a, b) =>
    (byId.get(a.id)?.name ?? '').localeCompare(byId.get(b.id)?.name ?? ''),
  );
  const unitStop = picked.find((id) => units.some((u) => u.id === id));
  const stop = selected?.id ?? inOrder[0]?.id;
  const seatOf = new Map(layout.agents.map((a) => [a.id, a]));

  return (
    <div
      ref={ref}
      data-testid="map"
      className={cn('relative min-h-0 flex-1', small && 'min-h-[500px]')}
    >
      <style href="everyone-map" precedence="default">
        {MOTION}
      </style>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none absolute inset-0 size-full"
      >
        {rings.map(({ name, rx, ry, y }) => (
          <g key={name}>
            <ellipse
              cx={width / 2}
              cy={height / 2}
              rx={rx}
              ry={ry}
              strokeWidth={1.5}
              className="fill-none stroke-zinc-200 dark:stroke-zinc-700"
            />
            <text
              x={width / 2}
              y={y + 5}
              textAnchor="middle"
              strokeWidth={10}
              strokeLinejoin="round"
              className="fill-zinc-600 stroke-background text-[14px] [paint-order:stroke] dark:fill-zinc-300"
            >
              {name}
            </text>
          </g>
        ))}
        {(rings.length ? [] : layout.agents).map((agent) => (
          <Land
            key={agent.id}
            agent={agent}
            pages={layout.pages.filter((m) => landsOn(agent.id, byId.get(m.id)))}
            opacity={only ? (only.has(agent.id) ? 0.2 : 0.03) : selectedMark ? 0.04 : 0.1}
          />
        ))}
        {selected &&
          layout.agents.map(
            (agent) =>
              selectedMark?.reads[agent.id] && (
                <Line key={agent.id} kind="reads" agent={agent} page={selected} still />
              ),
          )}
        {selected &&
          [...linked].map((id) => {
            const to = placeOf.get(id);
            return (
              to && (
                <path
                  key={id}
                  d={between(selected, to)}
                  data-link={`${selected.id} ${id}`}
                  strokeWidth={1.8}
                  className="stroke-foreground"
                />
              )
            );
          })}
        {!selected &&
          open.map(({ unitId, markId }) => {
            const [agent, page] = [seatOf.get(unitId), placeOf.get(markId)];
            return (
              agent &&
              page &&
              (!only || only.has(unitId)) && (
                <Line
                  key={`${unitId} ${markId}`}
                  kind="open"
                  agent={agent}
                  page={page}
                  still={still}
                />
              )
            );
          })}
        {layout.shelf && (
          <text
            x={layout.shelf.x}
            y={layout.shelf.y}
            className="fill-zinc-600 text-[14px] dark:fill-zinc-300"
          >
            {layout.shelf.text}
          </text>
        )}
      </svg>

      {/* biome-ignore lint/a11y/useSemanticElements: a drawing's buttons, not a form's fields */}
      <div role="group" aria-label="Agents around the map" onKeyDown={onArrows}>
        {units.map((unit, i) => {
          const place = seatOf.get(unit.id);
          return (
            place && (
              <UnitButton
                key={unit.id}
                unit={unit}
                place={place}
                small={small}
                dim={!unitLit(unit.id)}
                pressed={picked.includes(unit.id)}
                stop={unit.id === unitStop || (unitStop === undefined && i === 0)}
                still={still}
                onOpen={() => onUnit(unit)}
                onPoint={(on) => onPoint(on && unit.kind !== 'next' ? unit.id : undefined)}
              />
            )
          );
        })}
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: a drawing's buttons, not a form's fields */}
      <div role="group" aria-label="Pages on the map" onKeyDown={onArrows}>
        {inOrder.map((place) => {
          const mark = byId.get(place.id);
          return (
            mark && (
              <MarkButton
                key={mark.id}
                mark={mark}
                place={place}
                small={small}
                dim={Boolean(lit && !lit.has(mark.id))}
                only={only}
                pressed={mark.id === selectedId}
                found={Boolean(found?.has(mark.id))}
                stop={mark.id === stop}
                label={[
                  mark.name,
                  ...(found?.has(mark.id) ? ['Found'] : []),
                  ...describe(mark),
                ].join('. ')}
                onOpen={() => onOpen(mark)}
                onNear={(on) => setNearId(on ? mark.id : undefined)}
              />
            )
          );
        })}
      </div>

      <svg
        aria-hidden="true"
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none absolute inset-0 size-full"
        strokeWidth={4}
        strokeLinejoin="round"
      >
        {names.map(({ id, text, x, y, anchor }) => (
          <text
            key={id}
            data-name-of={id}
            textAnchor={anchor}
            className={cn(
              GLIDE,
              'fill-foreground stroke-background text-[14px] [paint-order:stroke]',
              byId.get(id)?.kind === 'page' ? 'font-medium' : 'font-semibold',
              lit && !lit.has(id) && 'invisible',
            )}
            style={{ transform: `translate(${x}px, ${y}px)` }}
          >
            {text}
          </text>
        ))}
        {layout.agents.map(({ id, label, labelX, labelY }) => (
          <text
            key={id}
            data-agent-name={id}
            textAnchor="middle"
            className={cn(
              GLIDE,
              'stroke-background font-semibold [paint-order:stroke]',
              small ? 'text-[13.5px]' : 'text-[16px]',
              unitLit(id) ? 'fill-foreground' : 'fill-zinc-600 dark:fill-zinc-400',
            )}
            style={{ transform: `translate(${labelX}px, ${labelY}px)` }}
          >
            {label}
          </text>
        ))}
      </svg>
      {near && nearMark && (
        <MarkCard
          place={near}
          width={width}
          height={height}
          title={nearMark.name}
          lines={describe(nearMark)}
        />
      )}
    </div>
  );
}
