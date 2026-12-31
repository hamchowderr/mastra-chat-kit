'use client';

import { PauseIcon, PlayIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { KnowledgeCircle } from '@/components/knowledge/knowledge-circle';
import { KnowledgeGroups } from '@/components/knowledge/knowledge-groups';
import { KnowledgeLinks } from '@/components/knowledge/knowledge-links';
import {
  FilterButton,
  SearchBox,
  SearchResults,
  type View,
  ViewSwitch,
} from '@/components/knowledge/map-controls';
import { HowToRead, Lead } from '@/components/knowledge/map-words';
import { PageDetailsView, when } from '@/components/knowledge/page-details';
import { PageSheet } from '@/components/knowledge/page-sheet';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { BODY_COLORS, useAgentLook } from '@/components/monitor/agent-face';
import { useIsMobile } from '@/hooks/use-mobile';
import { circleOf, NO_TOPIC, openPage, runsOf } from '@/lib/agent-controller/knowledge-circle';
import { linksAround, mostLinked, neighborsOf } from '@/lib/agent-controller/knowledge-links';
import { matches, type PageFilters, writerOf } from '@/lib/agent-controller/knowledge-pages';
import { topicColors } from '@/lib/agent-controller/knowledge-topics';
import type { Draft } from '@/lib/agent-controller/page-edits';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import {
  type MonitorCard,
  type MonitorStatus,
  useAgentMonitor,
} from '@/lib/agent-controller/use-agent-monitor';
import {
  type MapConversation,
  type MapPage,
  type MapTopic,
  useKnowledgeMap,
} from '@/lib/agent-controller/use-knowledge-map';
import { useKnowledgeSearch } from '@/lib/agent-controller/use-knowledge-search';
import { usePageDetails } from '@/lib/agent-controller/use-page-details';
import { cn } from '@/lib/utils';

const NONE: MapTopic[] = [];

export type MapAgent = { id: string; name: string };

/** A name for an agent the chat kit doesn't list. */
const capital = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** The agents to pick from: the chat, the specialists, and any other that opened a page. */
export function agentsOf(readers: { id: string }[], specialists: MapAgent[]): MapAgent[] {
  const names = new Map([['chat', 'Chat'], ...specialists.map((s) => [s.id, s.name] as const)]);
  for (const { id } of readers) if (!names.has(id)) names.set(id, capital(id));
  return [...names].map(([id, name]) => ({ id, name }));
}

/** What the avatar shows: the agent's run that has not ended, else how its last one ended. */
export function agentState(
  cards: MonitorCard[],
  agentId: string,
  connected: boolean,
): { status: MonitorStatus; tool?: string } {
  if (!connected) return { status: 'no-signal' };
  const run = runsOf(cards, agentId)[0];
  // A helper has no status of its own: it works while the agent it helps does.
  if (run && run.agentId !== agentId) return { status: 'working' };
  const card =
    run ?? cards.filter((c) => c.agentId === agentId).sort((a, b) => b.since - a.since)[0];
  if (!card) return { status: 'sleeping' };
  return { status: card.status, ...(card.tool ? { tool: card.tool } : {}) };
}

/** The picked agent's button, tinted with its color. */
function PickedTint({ agentId }: { agentId: string }) {
  const { color } = useAgentLook(agentId);
  return (
    <span
      aria-hidden
      className={cn(
        BODY_COLORS[color].className,
        'absolute inset-0 rounded-full bg-current opacity-15',
      )}
    />
  );
}

/** Whether there is room for a page's details beside the map. */
function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1023px)');
    const read = () => setWide(!query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return wide;
}

/**
 * The knowledge map (bead mastra-chat-kit-m7r.4): what the agents know, around one agent at
 * a time. Live: `useKnowledgeMap` for the pages, `useAgentMonitor` for the agent's status.
 */
export function KnowledgeMap({ className }: { className?: string }) {
  const monitor = useAgentMonitor();
  const specialists = useSpecialists();
  const [agentId, setAgentId] = useState('chat');
  const { map, connected } = useKnowledgeMap(agentId);
  const [paused, setPaused] = useState(false);

  const isMobile = useIsMobile();
  const wide = useWide();
  // Until the person picks one: the Circle is too small to use on a phone.
  const [picked, setView] = useState<View>();
  const view = picked ?? (isMobile ? 'groups' : 'circle');
  const [filters, setFilters] = useState<PageFilters>({ writtenBy: 'all' });
  const [selectedId, setSelectedId] = useState<string>();
  // Links keeps its middle when the details are closed.
  const [middleId, setMiddleId] = useState<string>();
  const select = (id: string | undefined) => {
    setSelectedId(id);
    if (id) setMiddleId(id);
  };
  const [question, setQuestion] = useState('');
  const search = useKnowledgeSearch(question);
  const { details, failed, reload } = usePageDetails(selectedId, map);
  // Text being edited, by page: opening another page keeps it.
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});

  const pages = map?.pages;
  const conversations = map?.conversations;
  const [talksShown, setTalksShown] = useState(true);
  const totals = map?.totals;
  const topics = totals?.topics ?? NONE;
  const agents = useMemo(() => agentsOf(totals?.agents ?? [], specialists), [totals, specialists]);
  const agent = agents.find((a) => a.id === agentId) ?? { id: 'chat', name: 'Chat' };
  const { circle, shown } = useMemo(() => {
    const all = pages ?? [];
    const shown = all.filter((p) => matches(p, agent.id, monitor.now, filters));
    return {
      shown,
      circle: circleOf(shown, agent.id, monitor.now, topics, talksShown ? conversations : []),
    };
  }, [pages, topics, conversations, talksShown, agent.id, monitor.now, filters]);
  const open = pages && openPage(pages, monitor.cards, agent.id);
  const colorOf = useMemo(() => topicColors(topics), [topics]);
  const linked = useMemo(
    () => neighborsOf(map?.links ?? []).get(selectedId ?? '') ?? new Set<string>(),
    [map, selectedId],
  );

  const links = useMemo(() => {
    const all = map?.links ?? [];
    const middle =
      [middleId, open?.id].find((id) => shown.some((p) => p.id === id)) ?? mostLinked(shown, all);
    return linksAround(shown, all, middle ?? '', agent.id);
  }, [map, shown, middleId, open?.id, agent.id]);

  // By name first, also for pages no agent finds (made-up ones), then what agents would
  // find. A page once, though a note on it can match as well.
  const foundPages = useMemo(() => {
    if (search.kind !== 'done') return [];
    const asked = question.trim().toLowerCase();
    const named = (pages ?? []).filter((p) => p.name.toLowerCase().includes(asked));
    const hits = search.hits.map((h) => ({ id: h.pageId, name: h.name }));
    return [...new Map([...named, ...hits].map(({ id, name }) => [id, { id, name }])).values()];
  }, [search, question, pages]);
  const found = useMemo(
    () => (search.kind === 'done' ? new Set(foundPages.map((p) => p.id)) : undefined),
    [search.kind, foundPages],
  );
  const inView = new Set((view === 'links' ? links : circle).marks.map((m) => m.page.id));

  const names = new Map(pages?.map((p) => [p.id, p.name]));
  const topicOf = (page: MapPage) =>
    (page.topicId && topics.find((t) => t.id === page.topicId)?.name) || NO_TOPIC;
  const writerName = (author: string) => {
    const writer = writerOf(author);
    if (writer.kind !== 'agent') return writer.kind === 'person' ? 'A person' : 'A folder';
    return agents.find((a) => a.id === writer.id)?.name ?? capital(writer.id);
  };
  const openedText = (page: MapPage) => {
    const { count, last } = page.opens[agent.id] ?? {};
    if (!count || !last) return `${agent.name} has never read it`;
    return `${agent.name} read it ${count === 1 ? 'once' : `${count} times`}, last ${when(last)}`;
  };
  /** What was done to each page in a conversation, newest first. */
  const describeTalk = ({ pages: touched }: MapConversation): string[] => {
    const lines = touched.flatMap(({ pageId, agentId, changed }) => {
      const name = names.get(pageId);
      return name
        ? [`${writerName(`agent:${agentId}`)} ${changed ? 'changed' : 'read'} ${name}`]
        : [];
    });
    return lines.length > 4 ? [...lines.slice(0, 3), `and ${lines.length - 3} more`] : lines;
  };
  const describe = (page: MapPage): string[] => {
    const { kind } = writerOf(page.updatedBy);
    return [
      topicOf(page),
      openedText(page),
      kind === 'agent'
        ? `Written by ${writerName(page.updatedBy)}`
        : kind === 'person'
          ? 'Written by a person'
          : 'Copied from a folder',
    ];
  };

  // A large map may not have it loaded.
  const selected = pages?.find((p) => p.id === selectedId) ?? details?.page;
  const panel = selected && (
    <PageDetailsView
      page={selected}
      details={details}
      failed={failed}
      topics={topics}
      pages={pages ?? []}
      colorOf={colorOf}
      agentId={agent.id}
      opened={openedText(selected)}
      nameOf={writerName}
      onSelect={select}
      draft={drafts[selected.id]}
      onDraft={(draft) => setDrafts((all) => ({ ...all, [selected.id]: draft }))}
      reload={reload}
      onDeleted={() => {
        setSelectedId(undefined);
        // Its mark is about to go, so the focus can't return there.
        document.querySelector<HTMLElement>('[type="search"]')?.focus();
      }}
    />
  );
  const close = (focus: boolean) => {
    const id = selectedId;
    setSelectedId(undefined);
    if (!focus) return;
    // Back to the page it was opened from.
    document.querySelector<HTMLElement | SVGElement>(`[data-page-id="${id}"]`)?.focus();
  };

  return (
    <div className={cn('mx-auto flex w-full max-w-[1400px] flex-col gap-5 p-4 sm:p-7', className)}>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto font-semibold text-[28px] leading-tight tracking-tight sm:text-[32px]">
          Knowledge
        </h1>
        {Boolean(totals?.pages) && (
          <>
            <SearchBox question={question} onAsk={setQuestion} />
            <FilterButton
              filters={filters}
              onChange={setFilters}
              talksShown={view !== 'links' && conversations?.length ? talksShown : undefined}
              onTalks={setTalksShown}
            />
            <ViewSwitch view={view} onChange={setView} />
            <button
              type="button"
              aria-label="Pause motion"
              title="Pause motion"
              aria-pressed={paused}
              onClick={() => setPaused((p) => !p)}
              className="inline-flex size-11 items-center justify-center rounded-xl bg-zinc-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 motion-reduce:hidden dark:bg-zinc-800"
            >
              {paused ? (
                <PlayIcon aria-hidden className="size-4" />
              ) : (
                <PauseIcon aria-hidden className="size-4" />
              )}
            </button>
          </>
        )}
      </header>

      {!pages || !totals ? (
        <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">
          Connecting to the knowledge map…
        </p>
      ) : (
        <>
          {!connected && (
            <p role="status" className="text-orange-800 text-sm dark:text-orange-400">
              Connection lost. The map may be out of date until it is back.
            </p>
          )}
          {totals.pages === 0 ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              No pages yet. Agents fill this map as they work: each page one of them writes shows up
              here.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <fieldset className="flex flex-wrap gap-1">
                  <legend className="sr-only">Agent in the middle</legend>
                  {agents.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-pressed={a.id === agent.id}
                      onClick={() => setAgentId(a.id)}
                      className={cn(
                        'relative inline-flex min-h-11 items-center gap-2 rounded-full py-1 pr-4 pl-1.5 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
                        a.id === agent.id
                          ? 'font-semibold'
                          : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
                      )}
                    >
                      {a.id === agent.id && <PickedTint agentId={a.id} />}
                      <AgentAvatar
                        {...agentState(monitor.cards, a.id, monitor.connected)}
                        agentId={a.id}
                        size={38}
                        still={paused}
                      />
                      <span className="relative">{a.name}</span>
                    </button>
                  ))}
                </fieldset>
                <Lead circle={circle} agent={agent} open={open} />
              </div>
              {totals.test > 0 && (
                <p className="self-start rounded-md border border-amber-600 px-2.5 py-1 text-amber-900 text-sm dark:border-amber-400 dark:text-amber-300">
                  Showing test data: {totals.test} of these {totals.pages} pages are made up. Agents
                  never see them.
                </p>
              )}
              {map.large && !map.loading && pages.length > 0 && (
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  Showing the {pages.length.toLocaleString()} pages {agent.name} reads most, of{' '}
                  {totals.pages.toLocaleString()} in all. Search finds the others.
                </p>
              )}
              <SearchResults
                search={search}
                found={foundPages}
                hidden={foundPages.filter((p) => !inView.has(p.id)).length}
                onSelect={select}
              />
              <div
                className={cn(
                  'grid items-start gap-6',
                  selected && wide && 'grid-cols-[minmax(0,1fr)_410px]',
                )}
              >
                {circle.marks.length === 0 ? (
                  <p role="status" className="py-10 text-center text-sm">
                    {map.loading
                      ? `Loading the pages ${agent.name} has read…`
                      : map.large && !pages.length
                        ? `${agent.name} has not read any of the ${totals.pages.toLocaleString()} pages yet.`
                        : 'No pages match these filters.'}
                  </p>
                ) : view === 'groups' ? (
                  <KnowledgeGroups
                    circle={circle}
                    colorOf={colorOf}
                    selectedId={selectedId}
                    openId={open?.id}
                    found={found}
                    onSelect={select}
                  />
                ) : view === 'links' ? (
                  <KnowledgeLinks
                    links={links}
                    openId={open?.id}
                    colorOf={colorOf}
                    selectedId={selectedId}
                    found={found}
                    onSelect={select}
                    describe={describe}
                  />
                ) : (
                  <KnowledgeCircle
                    circle={circle}
                    linked={linked}
                    agent={{ ...agent, ...agentState(monitor.cards, agent.id, monitor.connected) }}
                    openId={open?.id}
                    colorOf={colorOf}
                    selectedId={selectedId}
                    found={found}
                    onSelect={select}
                    still={paused}
                    describe={describe}
                    describeTalk={describeTalk}
                  />
                )}
                <PageSheet
                  name={selected?.name}
                  topic={selected ? topicOf(selected) : ''}
                  color={colorOf(selected?.topicId)}
                  wide={wide}
                  onClose={close}
                >
                  {panel}
                </PageSheet>
              </div>
              <HowToRead
                agent={agent}
                view={view}
                talks={circle.talks.length > 0 && view !== 'links'}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
