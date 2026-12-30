'use client';

import { type KeyboardEvent, useRef, useState } from 'react';
import { AgentAvatar, agentLook, BODY_COLORS } from '@/components/monitor/agent-avatar';
import {
  type Circle,
  type CircleMark,
  type CircleTopic,
  pointAt,
  RINGS,
  SLICE_FROM,
  shareText,
} from '@/lib/agent-controller/knowledge-circle';
import type { MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

const WIDTH = 1000;
const HEIGHT = 770;
/** The agent's part of the middle. */
const AGENT = 54;

/** Who wrote a page last: an agent by its id, a person, or a folder the pages came from. */
export type Writer = { kind: 'agent'; id: string } | { kind: 'person' | 'source' };

/** Mastra writes authors as `agent:<id>`, `user:<id>`, `sync:<source>` or `host`. */
export function writerOf(author: string): Writer {
  if (author.startsWith('agent:')) return { kind: 'agent', id: author.slice('agent:'.length) };
  return { kind: author.startsWith('user:') ? 'person' : 'source' };
}

/** What a mark shows inside, besides its color: eyes, a person, or lines of text. */
const WRITER_MARK = {
  agent: 'M-3.6 -3.4v5M3.6 -3.4v5',
  person: 'M0 -5.6a2.7 2.7 0 1 0 .01 0M-5.4 5.8c0-6.4 10.8-6.4 10.8 0',
  source: 'M-4.6 -3.8h9.2M-4.6 0h9.2M-4.6 3.8h5.4',
} as const;

/** A page: colored by who wrote it last, hollow when the agent never opened it. */
export function PageMark({ writer, r, opened }: { writer: Writer; r: number; opened: boolean }) {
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
        fillOpacity={opened ? 0.18 : 0}
        stroke="currentColor"
        strokeOpacity={opened ? 0.9 : 0.6}
        strokeWidth={1.4}
      />
      <path
        d={WRITER_MARK[writer.kind]}
        transform={`scale(${r / 13})`}
        fill="none"
        stroke="currentColor"
        strokeOpacity={opened ? 1 : 0.7}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

const points = (angle: number, radius: number) =>
  pointAt(angle, radius)
    .map((v) => v.toFixed(1))
    .join(' ');

function slicePath({ from, to }: CircleTopic): string {
  const outer = RINGS[3].edge;
  const large = to - from > 180 ? 1 : 0;
  return [
    `M${points(from, SLICE_FROM)}`,
    `A${SLICE_FROM} ${SLICE_FROM} 0 ${large} 1 ${points(to, SLICE_FROM)}`,
    `L${points(to, outer)}`,
    `A${outer} ${outer} 0 ${large} 0 ${points(from, outer)}Z`,
  ].join('');
}

const short = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

function TopicLabel({ topic }: { topic: CircleTopic }) {
  const [x, y] = pointAt((topic.from + topic.to) / 2, 366);
  const anchor = Math.abs(x) < 60 ? 'middle' : x > 0 ? 'start' : 'end';
  const none = topic.opens === 0;
  return (
    <text x={x} y={y} textAnchor={anchor} data-topic={topic.id ?? 'none'}>
      <tspan className="fill-foreground font-semibold text-[16px]">{short(topic.name, 15)}</tspan>
      <tspan
        x={x}
        dy={18}
        className={cn(
          'text-[14px]',
          none
            ? 'fill-orange-800 font-semibold dark:fill-orange-400'
            : 'fill-zinc-600 dark:fill-zinc-400',
        )}
      >
        {shareText(topic)}
      </tspan>
    </text>
  );
}

const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  .knowledge-open[data-moving] { animation: knowledge-open 2.4s linear infinite }
}
@keyframes knowledge-open { to { stroke-dashoffset: -24 } }
`;

/** The dotted line from the agent to the page it has open. */
function OpenLine({ mark, still }: { mark: CircleMark; still: boolean }) {
  const far = Math.hypot(mark.x, mark.y) || 1;
  const at = (d: number) => `${((mark.x / far) * d).toFixed(1)} ${((mark.y / far) * d).toFixed(1)}`;
  return (
    <path
      data-testid="open-line"
      data-page={mark.page.id}
      data-moving={still ? undefined : ''}
      className="knowledge-open stroke-foreground"
      d={`M${at(AGENT)}L${at(far - mark.r - 4)}`}
      strokeWidth={2.4}
      strokeDasharray="3 9"
      strokeLinecap="round"
      fill="none"
    />
  );
}

/**
 * The knowledge map's Circle (bead mastra-chat-kit-m7r.4): the agent in the middle, the
 * pages it opened most recently closest, one slice per topic. Tab reaches the marks, the
 * arrow keys move between them, Enter or a click keeps a page's card open.
 */
export function KnowledgeCircle({
  circle,
  agent,
  openId,
  still,
  describe,
}: {
  circle: Circle;
  agent: { id: string; name: string; status: MonitorStatus; tool?: string | undefined };
  /** The page the agent has open now. */
  openId: string | undefined;
  still: boolean;
  /** A page's lines under its name, on its card and in its accessible name. */
  describe: (mark: CircleMark) => string[];
}) {
  const [picked, setPicked] = useState<string>();
  const [near, setNear] = useState<string>();
  const svg = useRef<SVGSVGElement>(null);
  const { marks, topics } = circle;
  const find = (id: string | undefined) => marks.find((m) => m.page.id === id);
  const card = find(near) ?? find(picked);
  const open = find(openId);
  // One mark is in the Tab order; the arrow keys reach the others.
  const tabStop = (find(picked) ?? open ?? marks[0])?.page.id;

  const onKeyDown = (e: KeyboardEvent, index: number, id: string) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      const next = marks[(index + step + marks.length) % marks.length]?.page.id;
      svg.current?.querySelector<SVGGElement>(`[data-page-id="${next}"]`)?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPicked(id);
    } else if (e.key === 'Escape') {
      setPicked(undefined);
      setNear(undefined);
    }
  };

  return (
    // Below 640px the drawing scrolls sideways in its own box, never the page.
    <div className="overflow-x-auto">
      <div className="relative mx-auto aspect-[1000/770] w-full min-w-[640px] max-w-[1000px]">
        <style href="knowledge-circle" precedence="default">
          {MOTION}
        </style>
        {/* biome-ignore lint/a11y/useSemanticElements: a drawing, not a form's <fieldset> */}
        <svg
          ref={svg}
          viewBox={`${-WIDTH / 2} ${-HEIGHT / 2} ${WIDTH} ${HEIGHT}`}
          className="size-full"
          role="group"
          aria-label={`Pages around ${agent.name}`}
        >
          {topics.map((topic) => (
            <path
              key={topic.id ?? 'none'}
              data-slice={topic.id ?? 'none'}
              data-empty={topic.opens ? undefined : ''}
              d={slicePath(topic)}
              className={topic.opens ? 'fill-foreground/[0.035]' : 'stroke-zinc-500'}
              {...(topic.opens
                ? {}
                : { fill: 'none', strokeWidth: 1.2, strokeDasharray: '2 5', strokeOpacity: 0.8 })}
            />
          ))}
          {RINGS.map((ring, i) => (
            <circle
              key={ring.name}
              r={ring.edge}
              fill="none"
              className="stroke-foreground"
              strokeOpacity={[0.22, 0.17, 0.14, 0.12][i]}
            />
          ))}
          {RINGS.map((ring) => (
            <text
              key={ring.name}
              y={-ring.at + 5}
              textAnchor="middle"
              className="fill-zinc-600 text-[13px] dark:fill-zinc-400"
            >
              {ring.name}
            </text>
          ))}
          {topics.map((topic) => (
            <TopicLabel key={topic.id ?? 'none'} topic={topic} />
          ))}
          {open && <OpenLine mark={open} still={still} />}
          {marks.map((mark, i) => {
            const { page } = mark;
            return (
              // biome-ignore lint/a11y/useSemanticElements: an SVG drawing can't hold a <button>
              <g
                key={page.id}
                role="button"
                tabIndex={page.id === tabStop ? 0 : -1}
                aria-pressed={page.id === picked}
                aria-label={[page.name, ...describe(mark)].join('. ')}
                data-page-id={page.id}
                data-ring={RINGS[mark.ring]?.name}
                className="group cursor-pointer outline-none transition-transform duration-700 motion-reduce:transition-none"
                style={{ transform: `translate(${mark.x}px, ${mark.y}px)` }}
                onClick={() => setPicked(page.id === picked ? undefined : page.id)}
                onKeyDown={(e) => onKeyDown(e, i, page.id)}
                onMouseEnter={() => setNear(page.id)}
                onMouseLeave={() => setNear(undefined)}
                onFocus={() => setNear(page.id)}
                onBlur={() => setNear(undefined)}
              >
                <PageMark writer={writerOf(page.updatedBy)} r={mark.r} opened={mark.opens > 0} />
                <circle
                  r={mark.r + 4}
                  fill="none"
                  strokeWidth={2}
                  className={cn(
                    'stroke-foreground opacity-0 group-hover:opacity-70 group-focus-visible:opacity-100',
                    (page.id === picked || page.id === openId) && 'opacity-100',
                  )}
                />
              </g>
            );
          })}
        </svg>
        {/* In HTML, not in the drawing: Safari misplaces animated HTML inside an SVG. */}
        <div className="-translate-1/2 pointer-events-none absolute top-1/2 left-1/2 w-[11%]">
          <AgentAvatar
            status={agent.status}
            agentId={agent.id}
            tool={agent.tool}
            still={still}
            className="aspect-square h-auto! w-full!"
          />
        </div>
        {card && <PageCard mark={card} lines={describe(card)} />}
      </div>
    </div>
  );
}

/** Beside the mark, on the side with room. Its text is the mark's accessible name too. */
function PageCard({ mark, lines }: { mark: CircleMark; lines: string[] }) {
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
      <p className="font-medium">{mark.page.name}</p>
      {lines.map((line) => (
        <p key={line} className="text-xs text-zinc-600 dark:text-zinc-300">
          {line}
        </p>
      ))}
    </div>
  );
}
