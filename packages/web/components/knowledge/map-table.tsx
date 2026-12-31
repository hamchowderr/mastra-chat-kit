'use client';

import { ChevronRightIcon } from 'lucide-react';
import { type ReactNode, useContext, useState } from 'react';
import { GroupFace } from '@/components/knowledge/group-face';
import { pagesText, type Unit } from '@/components/knowledge/map-units';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { AgentLooks } from '@/components/monitor/agent-face';
import { type Column, hasRead, type TableRow } from '@/lib/agent-controller/knowledge-compare';
import { type Group, type Scope, topicName } from '@/lib/agent-controller/knowledge-view';
import type { KnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { useMapPart, useMapTable } from '@/lib/agent-controller/use-map-parts';
import { cn } from '@/lib/utils';

/** The most pages an open topic lists. */
const PAGES = 15;

const focus = 'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2';
const rowHead = `flex min-h-11 w-full items-center gap-1.5 rounded-xl px-2 py-1 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 ${focus}`;
const head = 'sticky left-0 z-10 w-[1%] min-w-40 max-w-64 border-b bg-background p-0 text-left';
const cell = 'border-b px-1 text-center tabular-nums';

function useTint() {
  const looks = useContext(AgentLooks);
  return (id: string) => tintClass(looks.get(id)?.color);
}

/** The pages of an open topic, and which columns have read each of them. */
function TopicPages({
  map,
  scope,
  columns,
  now,
  onSelect,
  onAll,
}: {
  map: KnowledgeMap | undefined;
  scope: Scope;
  columns: Column[];
  now: number;
  onSelect: (pageId: string) => void;
  onAll: () => void;
}) {
  const tint = useTint();
  const view = useMapPart(map, scope, PAGES, now);
  const line = (key: string, text: ReactNode, cells: ReactNode) => (
    <tr key={key}>
      <th scope="row" className={cn(head, 'pl-5 font-normal')}>
        {text}
      </th>
      {cells}
    </tr>
  );
  const empty = <td colSpan={columns.length + 1} className={cell} />;
  if (!view) return line('loading', <span className="block px-2 py-3">Loading…</span>, empty);
  return (
    <>
      {view.pages.map((page) =>
        line(
          page.id,
          <button type="button" onClick={() => onSelect(page.id)} className={rowHead}>
            <span className="min-w-0 [overflow-wrap:anywhere]">{page.name}</span>
          </button>,
          <>
            <td className={cell} />
            {columns.map((column) => (
              <td key={column.id} className={cn(cell, tint(column.id))}>
                {hasRead(page, column) && (
                  <>
                    <span
                      aria-hidden
                      className="inline-block size-3 rounded-full bg-(--tint) align-middle"
                    />
                    <span className="sr-only">Read</span>
                  </>
                )}
              </td>
            ))}
          </>,
        ),
      )}
      {view.total > view.pages.length &&
        line(
          'all',
          <button type="button" onClick={onAll} className={cn(rowHead, 'font-medium')}>
            See all {view.total.toLocaleString()}
          </button>,
          empty,
        )}
    </>
  );
}

function Count({ count, most, name }: { count: number; most: number; name: string }) {
  if (!count) return <span className="sr-only">0</span>;
  const size = 24 + 16 * Math.sqrt(count / most);
  const text = count.toLocaleString();
  return (
    <span
      title={`${name}: ${pagesText(count)}`}
      className="inline-grid place-items-center rounded-full bg-[color-mix(in_oklab,var(--tint)_28%,var(--background))] align-middle font-semibold text-[15px]"
      style={{ height: size, width: Math.max(size, text.length * 9 + 10) }}
    >
      {text}
    </span>
  );
}

function Face({ unit, still }: { unit: Unit; still: boolean }) {
  if (unit.kind === 'next') {
    return (
      <span className="grid size-11 place-items-center rounded-full bg-zinc-100 font-semibold dark:bg-zinc-800">
        +{unit.left}
      </span>
    );
  }
  if (unit.kind === 'group') {
    return <GroupFace id={unit.id} count={unit.count} awake={unit.reading > 0} size={44} />;
  }
  return (
    <AgentAvatar
      status={unit.agent.status}
      {...(unit.agent.tool ? { tool: unit.agent.tool } : {})}
      agentId={unit.id}
      size={44}
      still={still}
      full
    />
  );
}

/**
 * The map as a table (bead mastra-chat-kit-m7r.15): how many pages of each topic every agent, or
 * group of agents, has read. It is one plain table, so a screen reader's table commands work.
 */
export function MapTable({
  map,
  scope,
  units,
  groups,
  picked,
  now,
  still,
  onUnit,
  onSelect,
  onTopic,
}: {
  map: KnowledgeMap | undefined;
  /** Which pages it counts: the same ones as the map. */
  scope: Scope;
  /** Those around the map. */
  units: Unit[];
  /** All groups, when they are the columns. */
  groups: Group[] | undefined;
  picked: string[];
  now: number;
  still: boolean;
  onUnit: (unit: Unit) => void;
  onSelect: (pageId: string) => void;
  /** Lists every page of a topic. */
  onTopic: (topicId: string) => void;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const tint = useTint();
  const columns = units.flatMap((unit): Column[] =>
    unit.kind === 'next'
      ? []
      : [{ id: unit.id, members: unit.kind === 'group' ? unit.group.members : [unit.id] }],
  );
  const alone = groups?.filter(({ query }) => query && 'group' in query).length;
  const rows = useMapTable(map, scope, columns, alone, now);
  const nameOf = new Map(units.map((u) => [u.id, u.name]));
  const most = Math.max(1, ...(rows ?? []).flatMap((row) => Object.values(row.by)));

  const toggle = (topicId: string) =>
    setOpen((before) => {
      const next = new Set(before);
      if (!next.delete(topicId)) next.add(topicId);
      return next;
    });
  const topic = (row: TableRow) => {
    const expanded = open.has(row.topicId);
    return [
      <tr key={row.topicId}>
        <th scope="row" className={head}>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => toggle(row.topicId)}
            className={cn(rowHead, 'font-semibold')}
          >
            <ChevronRightIcon
              aria-hidden
              className={cn('size-4 shrink-0', expanded && 'rotate-90')}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{topicName(row)}</span>
          </button>
        </th>
        <td className={cell}>{row.pages.toLocaleString()}</td>
        {columns.map(({ id }) => (
          <td key={id} className={cn(cell, tint(id))}>
            <Count count={row.by[id] ?? 0} most={most} name={nameOf.get(id) ?? ''} />
          </td>
        ))}
      </tr>,
      expanded && (
        <TopicPages
          key={`${row.topicId} pages`}
          map={map}
          scope={{ ...scope, topicId: row.topicId }}
          columns={columns}
          now={now}
          onSelect={onSelect}
          onAll={() => onTopic(row.topicId)}
        />
      ),
    ];
  };

  const next = units.find((u) => u.kind === 'next');
  if (!rows) return <p role="status">Loading the table…</p>;
  if (!rows.length) return <p role="status">No pages match.</p>;
  return (
    <div className="relative min-h-0 flex-1 overflow-auto">
      <table className="w-full border-separate border-spacing-0 text-base">
        <caption className="sr-only">
          Pages of each topic read by each {groups ? 'group of agents' : 'agent'}
        </caption>
        <thead>
          <tr>
            <th scope="col" className={cn(head, 'top-0 z-20 px-2 align-bottom font-semibold')}>
              <span className="block pb-2">Topic</span>
            </th>
            <th
              scope="col"
              className="sticky top-0 z-10 border-b bg-background px-2 pb-2 align-bottom font-semibold"
            >
              Pages
            </th>
            {units
              .filter((unit) => unit.kind !== 'next')
              .map((unit) => (
                <th
                  key={unit.id}
                  scope="col"
                  className="sticky top-0 z-10 border-b bg-background p-0 align-bottom font-semibold"
                >
                  <button
                    type="button"
                    {...(unit.kind === 'agent' ? { 'aria-pressed': picked.includes(unit.id) } : {})}
                    onClick={() => onUnit(unit)}
                    className={cn(
                      tint(unit.id),
                      'inline-flex min-w-16 flex-col items-center gap-1 rounded-xl px-1.5 py-1.5 text-[15px] leading-tight',
                      picked.includes(unit.id)
                        ? 'bg-[color-mix(in_oklab,var(--tint)_15%,var(--background))]'
                        : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
                      focus,
                    )}
                  >
                    <Face unit={unit} still={still} />
                    {unit.name}
                  </button>
                </th>
              ))}
          </tr>
        </thead>
        <tbody>{rows.map(topic)}</tbody>
      </table>
      {next && (
        <button
          type="button"
          onClick={() => onUnit(next)}
          className={cn('mt-2 min-h-11 rounded-xl px-3 font-medium', focus)}
        >
          Next agents of this group
        </button>
      )}
    </div>
  );
}
