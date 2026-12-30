'use client';

import { useState } from 'react';
import { HEIGHT, PageCard, PageMarks, talkTitle, WIDTH } from '@/components/knowledge/page-marks';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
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
import type { MapConversation, MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

/** The agent's part of the middle. */
const AGENT = 54;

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
 * pages it opened most recently closest, one slice per topic.
 */
export function KnowledgeCircle({
  circle,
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

  return (
    // Below 640px the drawing scrolls sideways in its own box, never the page.
    <div className="overflow-x-auto">
      <div className="relative mx-auto aspect-[1000/770] w-full min-w-[640px] max-w-[1000px]">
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
            <path
              key={topic.id ?? 'none'}
              data-slice={topic.id ?? 'none'}
              data-empty={topic.opens ? undefined : ''}
              d={slicePath(topic)}
              className={topic.opens ? 'fill-foreground/[0.035]' : 'stroke-zinc-500'}
              {...(topic.opens ? {} : { fill: 'none', strokeWidth: 1.2, strokeDasharray: '2 5' })}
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
          <PageMarks
            marks={marks}
            talks={circle.talks}
            openId={openId}
            selectedId={selectedId}
            found={found}
            onSelect={onSelect}
            onNear={setNear}
            describe={describe}
            describeTalk={describeTalk}
          />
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
