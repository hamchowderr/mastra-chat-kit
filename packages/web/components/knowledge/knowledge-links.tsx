'use client';

import { useState } from 'react';
import { HEIGHT, PageCard, PageMarks, WIDTH } from '@/components/knowledge/page-marks';
import type { Links } from '@/lib/agent-controller/knowledge-links';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

/** With more pages than this on an oval, their names would run into each other. */
const NAMES = { 0: 1, 1: 10, 2: 16 } as const;

const short = (text: string) => (text.length > 17 ? `${text.slice(0, 16).trimEnd()}…` : text);

/**
 * How one page connects to others (bead mastra-chat-kit-m7r.6): it sits in the middle, the
 * pages linked with it around it, and theirs outside. Selecting a page moves it to the middle.
 */
export function KnowledgeLinks({
  links: { marks, lines },
  openId,
  selectedId,
  found,
  onSelect,
  describe,
}: {
  links: Links;
  /** The page the agent has open now. */
  openId: string | undefined;
  selectedId: string | undefined;
  /** The pages a question found: the others are dimmed. Missing: no question. */
  found: ReadonlySet<string> | undefined;
  onSelect: (id: string | undefined) => void;
  describe: (page: MapPage) => string[];
}) {
  const [near, setNear] = useState<string>();
  const middle = marks[0]?.page;
  const card = marks.find((m) => m.page.id === near);
  // The lines of the page under the pointer, else of the one in the middle.
  const lit = card?.page.id ?? middle?.id;
  const count = (step: number) => marks.filter((m) => m.step === step).length;
  const named = marks.filter((m) => count(m.step) <= NAMES[m.step]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-zinc-600 dark:text-zinc-300">
        {marks.length > 1 ? (
          <>
            <b className="font-semibold text-foreground">{middle?.name}</b> in the middle, the pages
            linked with it around it, and their links outside.
          </>
        ) : (
          <>
            <b className="font-semibold text-foreground">{middle?.name}</b> has no links to or from
            the pages shown.
          </>
        )}
      </p>
      {/* Below 640px the drawing scrolls sideways in its own box, never the page. */}
      <div className="overflow-x-auto">
        <div className="relative mx-auto aspect-[1000/770] w-full min-w-[640px] max-w-[1000px]">
          {/* biome-ignore lint/a11y/useSemanticElements: a drawing, not a form's <fieldset> */}
          <svg
            viewBox={`${-WIDTH / 2} ${-HEIGHT / 2} ${WIDTH} ${HEIGHT}`}
            className="size-full"
            role="group"
            aria-label={`Pages linked with ${middle?.name}`}
          >
            {lines.map(({ a, b }) => {
              const on = a.page.id === lit || b.page.id === lit;
              return (
                <line
                  key={`${a.page.id} ${b.page.id}`}
                  data-link={`${a.page.id} ${b.page.id}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  className="stroke-foreground"
                  strokeOpacity={on ? 0.7 : 0.18}
                  strokeWidth={on ? 1.8 : 1.2}
                />
              );
            })}
            <PageMarks
              marks={marks}
              openId={openId}
              selectedId={selectedId}
              found={found}
              onSelect={onSelect}
              onNear={setNear}
              describe={describe}
            />
            {named.map(({ page, x, y, r }) => (
              <text
                key={page.id}
                x={x}
                y={y + r + 19}
                textAnchor="middle"
                aria-hidden
                className={cn(
                  'pointer-events-none stroke-background text-[14px] [paint-order:stroke]',
                  found && !found.has(page.id)
                    ? 'fill-zinc-600 dark:fill-zinc-400'
                    : 'fill-foreground',
                )}
                strokeWidth={4}
              >
                {short(page.name)}
              </text>
            ))}
          </svg>
          {card && <PageCard mark={card} title={card.page.name} lines={describe(card.page)} />}
        </div>
      </div>
    </div>
  );
}
