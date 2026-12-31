'use client';

import type { ReactNode } from 'react';
import { type MapAgent, pagesText } from '@/components/knowledge/map-units';
import { PageDot } from '@/components/knowledge/page-pie';
import { PageSheet } from '@/components/knowledge/page-sheet';
import { mainButton, small } from '@/components/knowledge/page-style';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { AgentFace, useAgentLook } from '@/components/monitor/agent-face';
import type { Look } from '@/lib/agent-controller/knowledge-compare';
import type { PageFilters } from '@/lib/agent-controller/knowledge-pages';
import type { PageView } from '@/lib/agent-controller/knowledge-view';
import type { KnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { useMapPart } from '@/lib/agent-controller/use-map-parts';
import { cn } from '@/lib/utils';

// The card of an agent on the knowledge map, or of two side by side (bead mastra-chat-kit-m7r.15).

/** The most pages a card names under a heading. */
const CHIPS = 6;
/** The most agents it shares pages with. */
const SHARES = 5;

const focus = 'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2';
const chip = `inline-flex min-h-10 max-w-full items-center gap-2 rounded-full bg-zinc-100 py-1 pr-3.5 pl-2.5 text-left text-[15px] hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 ${focus}`;

/** How many pages, the first of them by name, and a button for all when there are more. */
function Pages({
  title,
  none,
  view,
  onSelect,
  onAll,
}: {
  title: string;
  /** What it says instead when there are none; without it, nothing. */
  none?: string;
  view: PageView | undefined;
  onSelect: (pageId: string) => void;
  onAll: () => void;
}) {
  if (!view || (!view.total && !none)) return null;
  const shown = view.pages.slice(0, CHIPS);
  return (
    <section aria-label={view.total ? title : none}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold">
          {view.total ? `${title}, ${view.total.toLocaleString()}` : none}
        </h3>
        {shown.length < view.total && (
          <button
            type="button"
            onClick={onAll}
            className={cn(
              '-my-2.5 -mr-3 min-h-11 shrink-0 rounded-xl px-3 font-medium text-[15px] underline underline-offset-4 hover:bg-zinc-100 dark:hover:bg-zinc-800',
              focus,
            )}
          >
            See all <span className="sr-only">{pagesText(view.total)}</span>
          </button>
        )}
      </div>
      {view.total > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {shown.map((page) => (
            <button key={page.id} type="button" onClick={() => onSelect(page.id)} className={chip}>
              <PageDot page={page} className="size-[18px] shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{page.name}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function Share({
  agent,
  pages,
  most,
  onPick,
}: {
  agent: MapAgent;
  pages: number;
  /** The pages it shares with the first one. */
  most: number;
  onPick: () => void;
}) {
  const { color } = useAgentLook(agent.id);
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        className={cn(
          '-mx-2 grid min-h-11 w-[calc(100%+1rem)] grid-cols-[2rem_minmax(0,1fr)] items-center gap-3 rounded-xl px-2 py-1.5 text-left text-[15px] hover:bg-zinc-100 dark:hover:bg-zinc-800',
          focus,
        )}
      >
        <AgentFace agentId={agent.id} className="size-8" />
        <span>
          <span className="flex flex-wrap justify-between gap-x-3">
            <b className="font-semibold">{agent.name}</b>
            <span className={small}>{pagesText(pages)}</span>
          </span>
          <span
            aria-hidden
            className={cn(tintClass(color), 'mt-0.5 block h-1.5 rounded-full bg-(--tint)')}
            style={{ width: `${Math.max(4, (pages / most) * 100)}%` }}
          />
        </span>
      </button>
    </li>
  );
}

type CardProps = {
  map: KnowledgeMap | undefined;
  agent: MapAgent;
  filters: PageFilters;
  now: number;
  onSelect: (pageId: string) => void;
  /** Every page the card is about, or only those with this look. */
  onAll: (look?: Look) => void;
};

/** The faces above a card's name. */
function Faces({ agents, still }: { agents: MapAgent[]; still: boolean }): ReactNode {
  return (
    <span className="flex">
      {agents.map((agent) => (
        <AgentAvatar
          key={agent.id}
          status={agent.status}
          {...(agent.tool ? { tool: agent.tool } : {})}
          agentId={agent.id}
          size={64}
          still={still}
          full
        />
      ))}
    </span>
  );
}

/** What an agent reads, whom it shares that with, and what changed since it read it. */
function AgentCard({
  map,
  agent,
  agents,
  filters,
  now,
  time,
  onTime,
  onCompare,
  onSelect,
  onAll,
}: CardProps & {
  agents: MapAgent[];
  /** Its pages lie by when it read them. */
  time: boolean;
  onTime: (on: boolean) => void;
  onCompare: (agentId: string) => void;
}) {
  const scope = { agentId: agent.id, filters };
  const all = useMapPart(map, scope, 1, now);
  const behind = useMapPart(map, { ...scope, look: 'behind' }, CHIPS, now);
  const alone = useMapPart(map, { ...scope, look: 'one' }, CHIPS, now);
  const shares = (all?.agents ?? [])
    .filter((a) => a.id !== agent.id)
    .slice(0, SHARES)
    .flatMap(({ id, pages }) => {
      const other = agents.find((a) => a.id === id);
      return other ? [{ other, pages }] : [];
    });
  return (
    <div className="flex flex-col gap-6">
      {agent.pages > 0 && (
        <button
          type="button"
          onClick={() => onTime(!time)}
          className={cn(mainButton, 'self-start')}
        >
          {time ? 'Back to the shared map' : 'See when it read them'}
        </button>
      )}
      <Pages
        title={`Changed since ${agent.name} read them`}
        view={behind}
        onSelect={onSelect}
        onAll={() => onAll('behind')}
      />
      {shares.length > 0 && (
        <section aria-label="Shares pages with">
          <h3 className="font-semibold">Shares pages with</h3>
          <p className={small}>Pick one to see the pages both have read.</p>
          <ul className="mt-2">
            {shares.map(({ other, pages }) => (
              <Share
                key={other.id}
                agent={other}
                pages={pages}
                most={shares[0]?.pages ?? 1}
                onPick={() => onCompare(other.id)}
              />
            ))}
          </ul>
        </section>
      )}
      {agent.pages > 0 && (
        <Pages
          title={`Only ${agent.name} reads`}
          none="Every page it reads is shared"
          view={alone}
          onSelect={onSelect}
          onAll={() => onAll('one')}
        />
      )}
    </div>
  );
}

/** What two agents have both read, and how much each has read without the other. */
function PairCard({
  map,
  agent,
  other,
  filters,
  now,
  onBack,
  onSelect,
  onAll,
}: CardProps & { other: MapAgent; onBack: () => void }) {
  const [a, b] = [agent.id, other.id];
  const both = useMapPart(map, { agentId: a, withId: b, filters }, CHIPS, now);
  const first = useMapPart(map, { agentId: a, filters }, 1, now);
  const second = useMapPart(map, { agentId: b, filters }, 1, now);
  const more = (one: PageView, name: string, not: string) =>
    `${name} has read ${(one.total - (both?.total ?? 0)).toLocaleString()} more that ${not} has not.`;
  return (
    <div className="flex flex-col gap-6">
      {both && first && second && (
        <p className={small}>
          {more(first, agent.name, other.name)} {more(second, other.name, agent.name)}
        </p>
      )}
      <Pages
        title="Both have read"
        none="They share no pages"
        view={both}
        onSelect={onSelect}
        onAll={() => onAll()}
      />
      <button type="button" onClick={onBack} className={cn(mainButton, 'self-start')}>
        Back to {agent.name}
      </button>
    </div>
  );
}

/** The card itself: of one agent, or of two. */
export function AgentSheet({
  agent,
  other,
  open,
  wide,
  still,
  onAgent,
  onClose,
  ...card
}: Omit<Parameters<typeof AgentCard>[0], 'agent'> & {
  agent: MapAgent | undefined;
  /** The one it is compared with. */
  other: MapAgent | undefined;
  open: boolean;
  wide: boolean;
  still: boolean;
  /** Back to one of them alone. */
  onAgent: (agentId: string) => void;
  onClose: () => void;
}) {
  const { color } = useAgentLook(agent?.id ?? '');
  const total = card.map?.totals.pages ?? 0;
  const line = other
    ? 'Side by side'
    : agent?.open
      ? `Reading ${agent.open} now`
      : `Has read ${(agent?.pages ?? 0).toLocaleString()} of ${pagesText(total)}`;
  return (
    <PageSheet
      name={open && agent ? (other ? `${agent.name} and ${other.name}` : agent.name) : undefined}
      topic={line}
      faces={<Faces agents={[agent, other].filter((a) => a !== undefined)} still={still} />}
      what={other ? 'Agents' : 'Agent'}
      color={color}
      wide={wide}
      onClose={onClose}
    >
      {agent && other ? (
        <PairCard {...card} agent={agent} other={other} onBack={() => onAgent(agent.id)} />
      ) : (
        agent && <AgentCard {...card} agent={agent} />
      )}
    </PageSheet>
  );
}
