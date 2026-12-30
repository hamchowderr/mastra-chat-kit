'use client';

import { useMemo, useState } from 'react';
import { HEIGHT, PageCard, PageMarks, PageNames, WIDTH } from '@/components/knowledge/page-marks';
import type { Links } from '@/lib/agent-controller/knowledge-links';
import { placeNames } from '@/lib/agent-controller/knowledge-names';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

/** Whether a name stays on the drawing. */
const onDrawing = (box: { left: number; right: number; top: number; bottom: number }) =>
  Math.max(-box.left, box.right) < WIDTH / 2 && Math.max(-box.top, box.bottom) < HEIGHT / 2;

/**
 * How one page connects to others (bead mastra-chat-kit-m7r.6): it sits in the middle, the
 * pages linked with it around it, and theirs outside. Selecting a page moves it to the middle.
 */
export function KnowledgeLinks({
  links: { marks, lines },
  colorOf,
  openId,
  selectedId,
  found,
  onSelect,
  describe,
}: {
  links: Links;
  colorOf: (topicId: string | undefined) => number;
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
  // The nearest pages first: `marks` starts in the middle and goes outward.
  const names = useMemo(
    () =>
      placeNames(
        marks.map(({ page, x, y, r }) => ({ id: page.id, name: page.name, x, y, r })),
        marks,
        [],
        onDrawing,
      ),
    [marks],
  );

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
        <div className="relative mx-auto aspect-[1040/850] w-full min-w-[680px] max-w-[1040px]">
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
              colorOf={colorOf}
              openId={openId}
              selectedId={selectedId}
              found={found}
              onSelect={onSelect}
              onNear={setNear}
              describe={describe}
            />
            <PageNames names={names} found={found} />
          </svg>
          {card && <PageCard mark={card} title={card.page.name} lines={describe(card.page)} />}
        </div>
      </div>
    </div>
  );
}
