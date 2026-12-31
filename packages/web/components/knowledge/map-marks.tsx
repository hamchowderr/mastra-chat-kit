'use client';

import { GLIDE } from '@/components/knowledge/map-agents';
import { PagePie } from '@/components/knowledge/page-pie';
import type { Placed } from '@/lib/agent-controller/knowledge-names';
import { behindOn } from '@/lib/agent-controller/knowledge-readers';
import type { Mark } from '@/lib/agent-controller/knowledge-view';
import { cn } from '@/lib/utils';

// The marks in the middle of the knowledge map (beads mastra-chat-kit-m7r.13 and .14): a page is
// a pie of its readers, a topic a ring of them with its number of pages inside.

const NO_ONE: ReadonlySet<string> = new Set();
/** The part of a topic's mark that its number has. */
const HOLE = 0.68;

function Count({ text, r }: { text: string; r: number }) {
  const size = Math.max(8.5, Math.min(17, (2 * r * HOLE * 0.88) / (0.6 * text.length)));
  return (
    <text
      textAnchor="middle"
      y={size * 0.35}
      fontSize={size}
      className="fill-foreground font-semibold tabular-nums"
    >
      {text}
    </text>
  );
}

export function MarkButton({
  mark,
  place,
  small,
  dim,
  only,
  pressed,
  found,
  stop,
  label,
  onOpen,
  onNear,
}: {
  mark: Mark;
  place: Placed;
  small: boolean;
  dim: boolean;
  /** The agents or groups whose shares are in color. */
  only: ReadonlySet<string> | undefined;
  pressed: boolean;
  found: boolean;
  /** Tab stops at this one. */
  stop: boolean;
  label: string;
  onOpen: () => void;
  onNear: (on: boolean) => void;
}) {
  const { r } = place;
  const size = Math.max(small ? 32 : 28, 2 * r + 10);
  const changed = mark.kind === 'page' && !dim && behindOn(mark.page).length > 0;
  return (
    <button
      type="button"
      tabIndex={stop ? 0 : -1}
      {...(mark.kind === 'page' ? { 'aria-pressed': pressed } : {})}
      aria-label={label}
      data-mark-id={mark.id}
      data-kind={mark.kind}
      data-found={found ? '' : undefined}
      data-dim={dim ? '' : undefined}
      onClick={onOpen}
      onMouseEnter={() => onNear(true)}
      onMouseLeave={() => onNear(false)}
      // Not when a closed page gives the focus back after a click.
      onFocus={(e) => e.target.matches(':focus-visible') && onNear(true)}
      onBlur={() => onNear(false)}
      className={cn(GLIDE, 'group absolute top-0 left-0 grid place-items-center outline-none')}
      style={{
        width: size,
        height: size,
        transform: `translate(${place.x - size / 2}px, ${place.y - size / 2}px)`,
      }}
    >
      <svg
        aria-hidden="true"
        viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
        className="size-full overflow-visible"
      >
        <circle r={r + 2} className="fill-background" />
        {mark.kind === 'more' ? (
          <>
            <circle r={r} className="fill-zinc-100 dark:fill-zinc-800" />
            <Count text={`+${mark.count.toLocaleString()}`} r={r} />
          </>
        ) : (
          <PagePie
            shares={mark}
            r={r}
            dim={dim && mark.kind === 'page'}
            only={dim ? NO_ONE : only}
          />
        )}
        {mark.kind === 'topic' && (
          <>
            <circle r={r * HOLE} className="fill-background" />
            <Count text={mark.pages.toLocaleString()} r={r} />
          </>
        )}
        {changed && (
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
}

/** Beside the mark, on the side with room. Its text is the mark's accessible name too. */
export function MarkCard({
  place,
  width,
  height,
  title,
  lines,
}: {
  place: Placed;
  width: number;
  height: number;
  title: string;
  lines: string[];
}) {
  const left = place.x + place.r + 240 > width;
  return (
    <div
      aria-hidden
      data-testid="page-card"
      className="-translate-y-1/2 pointer-events-none absolute z-10 w-56 rounded-xl border bg-popover p-3 text-popover-foreground text-sm shadow-lg"
      style={{
        top: Math.min(height - 50, Math.max(50, place.y)),
        ...(left
          ? { right: Math.max(0, Math.min(width - 224, width - place.x + place.r + 12)) }
          : { left: place.x + place.r + 12 }),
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
