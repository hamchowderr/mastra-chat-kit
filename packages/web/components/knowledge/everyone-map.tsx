'use client';

import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MapAgent } from '@/components/knowledge/agent-list';
import { AgentButton, between, GLIDE, Land, Line } from '@/components/knowledge/map-agents';
import { PagePie } from '@/components/knowledge/page-pie';
import { layoutMap } from '@/lib/agent-controller/knowledge-layout';
import { type Placed, placeNames } from '@/lib/agent-controller/knowledge-names';
import { behindOn, readsOf } from '@/lib/agent-controller/knowledge-readers';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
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

/** Beside the mark, on the side with room. Its text is the mark's accessible name too. */
function PageCard({
  mark,
  width,
  height,
  title,
  lines,
}: {
  mark: Placed;
  width: number;
  height: number;
  title: string;
  lines: string[];
}) {
  const left = mark.x + mark.r + 240 > width;
  return (
    <div
      aria-hidden
      data-testid="page-card"
      className="-translate-y-1/2 pointer-events-none absolute z-10 w-56 rounded-xl border bg-popover p-3 text-popover-foreground text-sm shadow-lg"
      style={{
        top: Math.min(height - 50, Math.max(50, mark.y)),
        ...(left
          ? { right: Math.max(0, Math.min(width - 224, width - mark.x + mark.r + 12)) }
          : { left: mark.x + mark.r + 12 }),
      }}
    >
      <p className="font-medium">{title}</p>
      {lines.map((line) => (
        <p key={line} className="text-xs text-zinc-600 dark:text-zinc-300">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * One map with every agent (bead mastra-chat-kit-m7r.13): the agents stand around it, and each
 * page is a pie of the agents that read it, sized by reads and nearest those that read it most.
 * Pages nobody reads lie along the bottom, and a dot marks a page changed since a read.
 */
export function EveryoneMap({
  agents,
  pages,
  small,
  lit,
  only,
  picked,
  selectedId,
  linked,
  found,
  still,
  describe,
  onSelect,
  onPick,
  onPoint,
}: {
  /** In the order they stand in. `openId`: the page it has open. */
  agents: (MapAgent & { openId?: string })[];
  pages: MapPage[];
  /** Drawn for a phone. */
  small: boolean;
  /** The pages that stand out; missing when all do. */
  lit: ReadonlySet<string> | undefined;
  /** The one agent whose shares are in color. */
  only: string | undefined;
  picked: string | undefined;
  selectedId: string | undefined;
  /** The pages linked with the selected one. */
  linked: ReadonlySet<string>;
  found: ReadonlySet<string> | undefined;
  still: boolean;
  describe: (page: MapPage) => string[];
  onSelect: (pageId: string | undefined) => void;
  onPick: (agentId: string) => void;
  /** The agent under the pointer or with the focus. */
  onPoint: (agentId: string | undefined) => void;
}) {
  const { ref, width, height } = useSize();
  const [nearId, setNearId] = useState<string>();
  const seats = agents.map((a) => `${a.id} ${a.name}`).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: a status change moves nothing
  const layout = useMemo(() => {
    const ids = new Set(agents.map((a) => a.id));
    return layoutMap(
      width,
      height,
      agents,
      pages.map((page) => {
        const reads: Record<string, number> = {};
        let others = 0;
        for (const [id, { count }] of Object.entries(page.opens)) {
          if (ids.has(id)) reads[id] = count;
          else others += count;
        }
        return { id: page.id, reads, others };
      }),
      small,
    );
  }, [seats, pages, width, height, small]);

  const byId = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const markOf = useMemo(() => new Map(layout.pages.map((m) => [m.id, m])), [layout]);
  // Pointing at an agent moves no name: names make room only for what stays.
  const wanted = selectedId || found ? lit : undefined;
  const names = useMemo(() => {
    const named = layout.pages
      .flatMap((mark) => {
        const page = byId.get(mark.id);
        return page && (!wanted || wanted.has(mark.id)) ? [{ ...mark, page }] : [];
      })
      .sort((a, b) => readsOf(b.page) - readsOf(a.page) || (a.id < b.id ? -1 : 1))
      .map(({ page, ...mark }) => ({ ...mark, name: page.name }));
    return placeNames(
      named,
      [...layout.pages, ...layout.agents.map(({ x, y, r }) => ({ x, y, r: r + 4 }))],
      [...layout.agents.map((a) => a.labelBox), ...(layout.shelf ? [layout.shelf.box] : [])],
      (box) => box.left >= 2 && box.right <= width - 2 && box.top >= 0 && box.bottom <= height,
    );
  }, [layout, byId, wanted, width, height]);

  const selected = selectedId ? markOf.get(selectedId) : undefined;
  const selectedPage = selectedId ? byId.get(selectedId) : undefined;
  const near = nearId === selectedId ? undefined : markOf.get(nearId ?? '');
  const nearPage = byId.get(nearId ?? '');
  const reads = (agentId: string, page: MapPage | undefined) =>
    Boolean(page?.opens[agentId]?.count);
  const agentLit = (id: string) =>
    only ? only === id : selectedPage ? reads(id, selectedPage) : true;
  const inOrder = [...layout.pages].sort((a, b) =>
    (byId.get(a.id)?.name ?? '').localeCompare(byId.get(b.id)?.name ?? ''),
  );
  const stop = selected?.id ?? inOrder[0]?.id;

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
        {layout.agents.map((agent) => (
          <Land
            key={agent.id}
            agent={agent}
            pages={layout.pages.filter((m) => reads(agent.id, byId.get(m.id)))}
            opacity={only ? (only === agent.id ? 0.2 : 0.03) : selectedPage ? 0.04 : 0.1}
          />
        ))}
        {selected &&
          layout.agents.map(
            (agent) =>
              reads(agent.id, selectedPage) && (
                <Line key={agent.id} kind="reads" agent={agent} page={selected} still />
              ),
          )}
        {selected &&
          [...linked].map((id) => {
            const to = markOf.get(id);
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
          agents.map(({ id, openId }) => {
            const agent = layout.agents.find((a) => a.id === id);
            const page = markOf.get(openId ?? '');
            return (
              agent &&
              page &&
              (!only || only === id) && (
                <Line key={id} kind="open" agent={agent} page={page} still={still} />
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
        {layout.agents.map((place, i) => {
          const agent = agents[i];
          return (
            agent && (
              <AgentButton
                key={agent.id}
                agent={agent}
                place={place}
                small={small}
                dim={!agentLit(agent.id)}
                pressed={picked === agent.id}
                stop={picked && agents.some((a) => a.id === picked) ? picked === agent.id : i === 0}
                still={still}
                onPick={() => onPick(agent.id)}
                onPoint={(on) => onPoint(on ? agent.id : undefined)}
              />
            )
          );
        })}
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: a drawing's buttons, not a form's fields */}
      <div role="group" aria-label="Pages on the map" onKeyDown={onArrows}>
        {inOrder.map((mark) => {
          const page = byId.get(mark.id);
          if (!page) return null;
          const { r } = mark;
          const size = Math.max(small ? 32 : 28, 2 * r + 10);
          const dim = Boolean(lit && !lit.has(page.id));
          const pressed = page.id === selectedId;
          return (
            <button
              key={page.id}
              type="button"
              tabIndex={page.id === stop ? 0 : -1}
              aria-pressed={pressed}
              aria-label={[
                page.name,
                ...(found?.has(page.id) ? ['Found'] : []),
                ...describe(page),
              ].join('. ')}
              data-page-id={page.id}
              data-found={found?.has(page.id) ? '' : undefined}
              data-dim={dim ? '' : undefined}
              onClick={() => onSelect(pressed ? undefined : page.id)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                onSelect(undefined);
                setNearId(undefined);
              }}
              onMouseEnter={() => setNearId(page.id)}
              onMouseLeave={() => setNearId(undefined)}
              // Not when a closed page gives the focus back after a click.
              onFocus={(e) => e.target.matches(':focus-visible') && setNearId(page.id)}
              onBlur={() => setNearId(undefined)}
              className={cn(
                GLIDE,
                'group absolute top-0 left-0 grid place-items-center outline-none',
              )}
              style={{
                width: size,
                height: size,
                transform: `translate(${mark.x - size / 2}px, ${mark.y - size / 2}px)`,
              }}
            >
              <svg
                aria-hidden="true"
                viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
                className="size-full overflow-visible"
              >
                <circle r={r + 2} className="fill-background" />
                <PagePie page={page} r={r} dim={dim} only={only} />
                {!dim && behindOn(page).length > 0 && (
                  <circle
                    cx={r * 0.78}
                    cy={-r * 0.78}
                    r={Math.min(5, Math.max(3, r * 0.4))}
                    strokeWidth={2}
                    data-testid="changed-dot"
                    className="fill-foreground stroke-background"
                  />
                )}
                <circle
                  r={r + 4}
                  strokeWidth={2.5}
                  className={cn(
                    'fill-none stroke-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100',
                    pressed && 'opacity-100',
                  )}
                />
              </svg>
            </button>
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
              'fill-foreground stroke-background font-medium text-[14px] [paint-order:stroke]',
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
              agentLit(id) ? 'fill-foreground' : 'fill-zinc-600 dark:fill-zinc-400',
            )}
            style={{ transform: `translate(${labelX}px, ${labelY}px)` }}
          >
            {label}
          </text>
        ))}
      </svg>
      {near && nearPage && (
        <PageCard
          mark={near}
          width={width}
          height={height}
          title={nearPage.name}
          lines={describe(nearPage)}
        />
      )}
    </div>
  );
}
