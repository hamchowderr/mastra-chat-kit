'use client';

import { useMemo, useState } from 'react';
import {
  HEIGHT,
  PageCard,
  PageMarks,
  PageNames,
  talkTitle,
  WIDTH,
} from '@/components/knowledge/page-marks';
import { topicClass } from '@/components/knowledge/topic-colors';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import {
  type Circle,
  type CircleMark,
  type CircleTopic,
  type Placed,
  pointAt,
  RINGS,
  SLICE_FROM,
  shareText,
} from '@/lib/agent-controller/knowledge-circle';
import { type Box, placeNames, short } from '@/lib/agent-controller/knowledge-names';
import type { MonitorStatus } from '@/lib/agent-controller/use-agent-monitor';
import type { MapConversation, MapPage } from '@/lib/agent-controller/use-knowledge-map';

/** The agent's part of the middle. */
const AGENT = 60;

const points = (angle: number, radius: number) =>
  pointAt(angle, radius)
    .map((v) => v.toFixed(1))
    .join(' ');

/** One ring's part of a topic's slice. */
function bandPath({ from, to }: CircleTopic, ring: number): string {
  const inner = ring ? (RINGS[ring - 1]?.edge ?? 0) + 1.5 : SLICE_FROM;
  const outer = RINGS[ring]?.edge ?? inner;
  const [a, b] = [from + 0.4, to - 0.4];
  const large = b - a > 180 ? 1 : 0;
  return [
    `M${points(a, inner)}`,
    `A${inner} ${inner} 0 ${large} 1 ${points(b, inner)}`,
    `L${points(b, outer)}`,
    `A${outer} ${outer} 0 ${large} 0 ${points(a, outer)}Z`,
  ].join('');
}

/** How strong a ring's color is: the pages read most recently sit on the strongest. */
const STRENGTH = [0.34, 0.22, 0.14, 0.08];
const NEVER_READ = 0.07;

function TopicLabel({ topic }: { topic: CircleTopic }) {
  const [x, y] = pointAt((topic.from + topic.to) / 2, 376);
  const anchor = Math.abs(x) < 60 ? 'middle' : x > 0 ? 'start' : 'end';
  // Above the circle both lines go up, below it both go down.
  const top = y + (y > 250 ? 14 : y < -250 ? -10 : 0);
  return (
    <text x={x} y={top} textAnchor={anchor} data-topic={topic.id ?? 'none'}>
      <tspan className="fill-(--topic-text) font-semibold text-[17px]">
        {short(topic.name, 17)}
      </tspan>
      <tspan x={x} dy={18} className="fill-zinc-600 text-[13.5px] dark:fill-zinc-400">
        {shareText(topic)}
      </tspan>
    </text>
  );
}

const EDGE = RINGS[3].edge;
/** Kept free of page names: the agent, and the rings' names. */
const RESERVED: Box[] = [
  { left: -AGENT, right: AGENT, top: -AGENT, bottom: AGENT },
  ...RINGS.map(({ at }) => ({ left: -44, right: 44, top: -at - 9, bottom: -at + 9 })),
];
/** Whether a name stays inside the circle, so it can't run into a topic's name. */
const inCircle = ({ left, right, top, bottom }: Box) =>
  Math.hypot(Math.max(-left, right), Math.max(-top, bottom)) < EDGE + 6;

const MOTION = `
@media (prefers-reduced-motion: no-preference) {
  .knowledge-open[data-moving] { animation: knowledge-open 2.4s linear infinite }
}
@keyframes knowledge-open { to { stroke-dashoffset: -24 } }
`;

/** A line between two marks, bent towards the middle but always around the agent there. */
export function linkPath(a: Placed, b: Placed): string {
  const [x, y] = [a.x + b.x, a.y + b.y];
  const far = Math.hypot(x, y);
  // Marks right across from each other: go around at a right angle to the line between them.
  const [dx, dy] =
    far > 1 ? [x / far, y / far] : [-a.y / Math.hypot(a.x, a.y), a.x / Math.hypot(a.x, a.y)];
  const middle = Math.max(far * 0.43, SLICE_FROM + 30);
  const at = (d: number, sum: number) => (2 * d * middle - sum / 2).toFixed(1);
  return `M${a.x} ${a.y}Q${at(dx, x)} ${at(dy, y)} ${b.x} ${b.y}`;
}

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
 * pages it opened most recently closest, one slice per topic.
 */
export function KnowledgeCircle({
  circle,
  colorOf,
  linked,
  agent,
  openId,
  selectedId,
  found,
  onSelect,
  still,
  describe,
  describeTalk,
}: {
  circle: Circle;
  colorOf: (topicId: string | undefined) => number;
  /** The pages linked with the selected one. */
  linked: ReadonlySet<string>;
  agent: { id: string; name: string; status: MonitorStatus; tool?: string | undefined };
  /** The page the agent has open now. */
  openId: string | undefined;
  selectedId: string | undefined;
  /** The pages a question found: the others are dimmed. Missing: no question. */
  found: ReadonlySet<string> | undefined;
  onSelect: (id: string | undefined) => void;
  still: boolean;
  /** A page's lines under its name, on its card and in its accessible name. */
  describe: (page: MapPage) => string[];
  describeTalk: (talk: MapConversation) => string[];
}) {
  const [near, setNear] = useState<string>();
  const { marks, topics } = circle;
  const find = (id: string | undefined) => marks.find((m) => m.page.id === id);
  const card = find(near);
  const talk = circle.talks.find((t) => t.talk.id === near);
  const open = find(openId);
  const selected = find(selectedId);
  const joined = selected ? marks.filter((m) => linked.has(m.page.id)) : [];

  const names = useMemo(() => {
    // The selected page first, then the ones it is linked with, then the most read.
    const first = (id: string) => (id === selectedId ? 2 : linked.has(id) || id === openId ? 1 : 0);
    return placeNames(
      marks
        .filter((m) => !found || found.has(m.page.id))
        .sort((a, b) => first(b.page.id) - first(a.page.id) || b.opens - a.opens)
        .map(({ page, x, y, r }) => ({ id: page.id, name: page.name, x, y, r })),
      // Every mark, also one whose own name is not drawn.
      [...marks, ...circle.talks],
      RESERVED,
      inCircle,
    );
  }, [marks, circle.talks, found, selectedId, openId, linked]);

  return (
    // Below 640px the drawing scrolls sideways in its own box, never the page.
    <div className="overflow-x-auto">
      <div className="relative mx-auto aspect-[1040/850] w-full min-w-[680px] max-w-[1040px]">
        <style href="knowledge-circle" precedence="default">
          {MOTION}
        </style>
        {/* biome-ignore lint/a11y/useSemanticElements: a drawing, not a form's <fieldset> */}
        <svg
          viewBox={`${-WIDTH / 2} ${-HEIGHT / 2} ${WIDTH} ${HEIGHT}`}
          className="size-full"
          role="group"
          aria-label={`Pages around ${agent.name}`}
        >
          {topics.map((topic) => (
            <g
              key={topic.id ?? 'none'}
              data-slice={topic.id ?? 'none'}
              data-never-read={topic.opens ? undefined : ''}
              className={topicClass(colorOf(topic.id))}
            >
              {RINGS.map((ring, i) => (
                <path
                  key={ring.name}
                  d={bandPath(topic, i)}
                  className="fill-(--topic)"
                  fillOpacity={topic.opens ? STRENGTH[i] : NEVER_READ}
                />
              ))}
              <TopicLabel topic={topic} />
            </g>
          ))}
          {RINGS.map((ring) => (
            <text
              key={ring.name}
              y={-ring.at + 5}
              textAnchor="middle"
              className="fill-zinc-600 font-medium text-[13px] dark:fill-zinc-400"
            >
              {ring.name}
            </text>
          ))}
          {selected &&
            joined.map(({ page, x, y, r }) => (
              <path
                key={page.id}
                data-link={`${selected.page.id} ${page.id}`}
                className="stroke-foreground"
                strokeOpacity={0.7}
                strokeWidth={2}
                fill="none"
                d={linkPath(selected, { x, y, r })}
              />
            ))}
          {open && <OpenLine mark={open} still={still} />}
          <PageMarks
            marks={marks}
            talks={circle.talks}
            colorOf={colorOf}
            openId={openId}
            selectedId={selectedId}
            found={found}
            onSelect={onSelect}
            onNear={setNear}
            describe={describe}
            describeTalk={describeTalk}
          />
          <PageNames names={names} />
        </svg>
        {/* In HTML, not in the drawing: Safari misplaces animated HTML inside an SVG. */}
        <div className="-translate-1/2 pointer-events-none absolute top-1/2 left-1/2 w-[14%]">
          <AgentAvatar
            status={agent.status}
            agentId={agent.id}
            tool={agent.tool}
            still={still}
            className="aspect-square h-auto! w-full!"
          />
        </div>
        {card && <PageCard mark={card} title={card.page.name} lines={describe(card.page)} />}
        {talk && (
          <PageCard
            mark={talk}
            title={`Conversation: ${talkTitle(talk.talk)}`}
            lines={describeTalk(talk.talk)}
          />
        )}
      </div>
    </div>
  );
}
