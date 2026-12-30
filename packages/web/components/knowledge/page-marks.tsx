'use client';

import { type KeyboardEvent, useRef } from 'react';
import { agentLook, BODY_COLORS } from '@/components/monitor/agent-avatar';
import {
  type Placed,
  type PlacedPage,
  RINGS,
  type TalkMark,
} from '@/lib/agent-controller/knowledge-circle';
import { type Writer, writerOf } from '@/lib/agent-controller/knowledge-pages';
import type { MapConversation, MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

/** The size of a drawing of pages, its middle at 0 0. */
export const WIDTH = 1000;
export const HEIGHT = 770;

/** The least a mark's lines may fade: any less is under 3:1 on the background. */
const FAINT = 0.75;

/** What a mark shows inside, besides its color: eyes, a person, or lines of text. */
const WRITER_MARK = {
  agent: 'M-3.6 -3.4v5M3.6 -3.4v5',
  person: 'M0 -5.6a2.7 2.7 0 1 0 .01 0M-5.4 5.8c0-6.4 10.8-6.4 10.8 0',
  source: 'M-4.6 -3.8h9.2M-4.6 0h9.2M-4.6 3.8h5.4',
} as const;

/**
 * A page: colored by who wrote it last, hollow when the agent never opened it. A dimmed one
 * is small and empty instead of faint, so it still stands out from the background.
 */
export function PageMark({
  writer,
  r: size,
  opened,
  dim = false,
}: {
  writer: Writer;
  r: number;
  opened: boolean;
  dim?: boolean | undefined;
}) {
  const r = dim ? size * 0.6 : size;
  const color =
    writer.kind === 'agent'
      ? BODY_COLORS[agentLook(writer.id).color].className
      : 'text-zinc-600 dark:text-zinc-300';
  return (
    <g className={color}>
      <circle r={r} className="fill-background" />
      <circle
        r={r}
        fill="currentColor"
        fillOpacity={opened && !dim ? 0.18 : 0}
        stroke="currentColor"
        strokeOpacity={opened && !dim ? 0.9 : FAINT}
        strokeWidth={1.4}
      />
      {!dim && (
        <path
          d={WRITER_MARK[writer.kind]}
          transform={`scale(${r / 13})`}
          fill="none"
          stroke="currentColor"
          strokeOpacity={opened ? 1 : FAINT}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </g>
  );
}

/** A conversation: a speech bubble, hollow when the agent took no part in it. */
export function TalkShape({
  r,
  opened,
  dim = false,
}: {
  r: number;
  opened: boolean;
  dim?: boolean | undefined;
}) {
  return (
    <path
      d="M-9 -9h18a3 3 0 0 1 3 3v9a3 3 0 0 1 -3 3h-10l-6 6v-6h-2a3 3 0 0 1 -3 -3v-9a3 3 0 0 1 3 -3z"
      transform={`scale(${((dim ? 0.6 : 1) * r) / 13})`}
      strokeWidth={1.8}
      strokeLinejoin="round"
      className={cn(
        'stroke-zinc-600 dark:stroke-zinc-300',
        opened && !dim ? 'fill-zinc-600 dark:fill-zinc-300' : 'fill-background',
      )}
    />
  );
}

export const talkHref = (talk: MapConversation) => `/#thread=${encodeURIComponent(talk.id)}`;
export const talkTitle = (talk: MapConversation) => talk.title || 'Untitled chat';

/**
 * The pages of a drawing, as buttons, and its conversations, as links. Tab reaches the marks, the arrow keys move between
 * them, Enter or a click selects one and Escape lets go of it.
 */
export function PageMarks({
  marks,
  talks = [],
  openId,
  selectedId,
  found,
  onSelect,
  onNear,
  describe,
  describeTalk,
}: {
  marks: (PlacedPage & { ring?: number })[];
  talks?: TalkMark[];
  openId: string | undefined;
  selectedId: string | undefined;
  found: ReadonlySet<string> | undefined;
  onSelect: (id: string | undefined) => void;
  /** The page under the pointer or with the focus. */
  onNear: (id: string | undefined) => void;
  describe: (page: MapPage) => string[];
  describeTalk?: (talk: MapConversation) => string[];
}) {
  const group = useRef<SVGGElement>(null);
  // One mark is in the Tab order; the arrow keys reach the others.
  const has = (id: string | undefined) => marks.some((m) => m.page.id === id);
  const tabStop = [selectedId, openId].find(has) ?? marks[0]?.page.id;

  const count = marks.length + talks.length;
  /** `id` is missing for a conversation: Enter follows its link. */
  const onKeyDown = (e: KeyboardEvent, index: number, id?: string) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      (group.current?.children[(index + step + count) % count] as SVGElement | undefined)?.focus();
    } else if (id && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onSelect(id);
    } else if (e.key === 'Escape') {
      onSelect(undefined);
      onNear(undefined);
    }
  };

  return (
    <g ref={group}>
      {marks.map((mark, i) => {
        const { page } = mark;
        return (
          // biome-ignore lint/a11y/useSemanticElements: an SVG drawing can't hold a <button>
          <g
            key={page.id}
            role="button"
            tabIndex={page.id === tabStop ? 0 : -1}
            aria-pressed={page.id === selectedId}
            aria-label={[
              page.name,
              ...(found?.has(page.id) ? ['Found'] : []),
              ...describe(page),
            ].join('. ')}
            data-page-id={page.id}
            data-ring={mark.ring === undefined ? undefined : RINGS[mark.ring]?.name}
            data-found={found?.has(page.id) ? '' : undefined}
            className="group cursor-pointer outline-none transition-transform duration-700 motion-reduce:transition-none"
            data-dim={found && !found.has(page.id) ? '' : undefined}
            style={{ transform: `translate(${mark.x}px, ${mark.y}px)` }}
            onClick={() => onSelect(page.id === selectedId ? undefined : page.id)}
            onKeyDown={(e) => onKeyDown(e, i, page.id)}
            onMouseEnter={() => onNear(page.id)}
            onMouseLeave={() => onNear(undefined)}
            onFocus={() => onNear(page.id)}
            onBlur={() => onNear(undefined)}
          >
            <PageMark
              writer={writerOf(page.updatedBy)}
              r={mark.r}
              opened={mark.opens > 0}
              dim={found && !found.has(page.id)}
            />
            <circle
              r={mark.r + 4}
              fill="none"
              strokeWidth={2}
              className={cn(
                'stroke-foreground opacity-0 group-hover:opacity-70 group-focus-visible:opacity-100',
                (page.id === selectedId || page.id === openId || found?.has(page.id)) &&
                  'opacity-100',
              )}
            />
          </g>
        );
      })}
      {talks.map(({ talk, x, y, r, ring, last }, i) => (
        <a
          key={talk.id}
          href={talkHref(talk)}
          tabIndex={!tabStop && i === 0 ? 0 : -1}
          aria-label={[`Conversation: ${talkTitle(talk)}`, ...(describeTalk?.(talk) ?? [])].join(
            '. ',
          )}
          data-thread-id={talk.id}
          data-ring={RINGS[ring]?.name}
          className="group outline-none transition-transform duration-700 motion-reduce:transition-none"
          style={{ transform: `translate(${x}px, ${y}px)` }}
          onKeyDown={(e) => onKeyDown(e, marks.length + i)}
          onMouseEnter={() => onNear(talk.id)}
          onMouseLeave={() => onNear(undefined)}
          onFocus={() => onNear(talk.id)}
          onBlur={() => onNear(undefined)}
        >
          <TalkShape
            r={r}
            opened={last !== undefined}
            dim={found && !talk.pages.some((p) => found.has(p.pageId))}
          />
          <circle
            r={r + 4}
            strokeWidth={2}
            className="fill-transparent stroke-foreground opacity-0 group-hover:opacity-70 group-focus-visible:opacity-100"
          />
        </a>
      ))}
    </g>
  );
}

/** Beside the mark, on the side with room. Its text is the mark's accessible name too. */
export function PageCard({ mark, title, lines }: { mark: Placed; title: string; lines: string[] }) {
  const right = mark.x < 180;
  const gap = mark.r + 12;
  return (
    <div
      aria-hidden
      data-testid="page-card"
      className="-translate-y-1/2 pointer-events-none absolute z-10 w-56 rounded-lg border bg-popover p-3 text-popover-foreground text-sm shadow-lg"
      style={{
        top: `${Math.min(88, Math.max(12, ((mark.y + HEIGHT / 2) / HEIGHT) * 100))}%`,
        ...(right
          ? { left: `${((mark.x + gap + WIDTH / 2) / WIDTH) * 100}%` }
          : { right: `${((WIDTH / 2 - mark.x + gap) / WIDTH) * 100}%` }),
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
