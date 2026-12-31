'use client';

import { PauseIcon, PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AgentList, type MapAgent } from '@/components/knowledge/agent-list';
import { EveryoneMap } from '@/components/knowledge/everyone-map';
import { FilterButton, SearchBox, SearchResults } from '@/components/knowledge/map-controls';
import { MapLead } from '@/components/knowledge/map-lead';
import { PageDetailsView } from '@/components/knowledge/page-details';
import { useTopColor } from '@/components/knowledge/page-pie';
import { PageSheet } from '@/components/knowledge/page-sheet';
import { AgentLooks, useApartLooks } from '@/components/monitor/agent-face';
import { useIsMobile } from '@/hooks/use-mobile';
import { MOST, seatOrder } from '@/lib/agent-controller/knowledge-layout';
import { matches, type PageFilters, writerOf } from '@/lib/agent-controller/knowledge-pages';
import {
  behindOn,
  listed,
  NO_TOPIC,
  openPage,
  readersOf,
  readsOf,
  runsOf,
} from '@/lib/agent-controller/knowledge-readers';
import type { Draft } from '@/lib/agent-controller/page-edits';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import {
  type MonitorCard,
  type MonitorStatus,
  useAgentMonitor,
} from '@/lib/agent-controller/use-agent-monitor';
import {
  type MapPage,
  type MapReader,
  type MapTopic,
  useKnowledgeMap,
} from '@/lib/agent-controller/use-knowledge-map';
import { useKnowledgeSearch } from '@/lib/agent-controller/use-knowledge-search';
import { usePageDetails } from '@/lib/agent-controller/use-page-details';
import { cn } from '@/lib/utils';

const NO_TOPICS: MapTopic[] = [];
const NO_READERS: MapReader[] = [];
const NO_PAGES: MapPage[] = [];

/** A name for an agent the chat kit doesn't list. */
const capital = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** The agents of the map: the chat, the specialists, and any other that opened a page. */
function agentsOf(readers: { id: string }[], specialists: { id: string; name: string }[]) {
  const names = new Map([['chat', 'Chat'], ...specialists.map((s) => [s.id, s.name] as const)]);
  for (const { id } of readers) if (!names.has(id)) names.set(id, capital(id));
  return [...names].map(([id, name]) => ({ id, name }));
}

/** What the avatar shows: the agent's run that has not ended, else how its last one ended. */
function agentState(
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

/** Whether there is room for a page's card beside the map. */
function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 1239px)');
    const read = () => setWide(!query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, []);
  return wide;
}

/** The most-read ones of a list that is too long, in their old order. */
function mostRead<T>(
  items: T[],
  most: number,
  reads: (item: T) => number,
  keep: (item: T) => boolean,
) {
  if (items.length <= most) return items;
  const rank = (item: T) => (keep(item) ? Number.POSITIVE_INFINITY : reads(item));
  const kept = new Set([...items].sort((a, b) => (rank(b) > rank(a) ? 1 : -1)).slice(0, most));
  return items.filter((item) => kept.has(item));
}

const navLink =
  'inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-zinc-600 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring dark:text-zinc-300';

/**
 * The knowledge page (bead mastra-chat-kit-m7r.13): what the agents know, on one map with all
 * of them. Live: `useKnowledgeMap` for the pages, `useAgentMonitor` for the agents' status.
 */
export function KnowledgeMap({ className }: { className?: string }) {
  const monitor = useAgentMonitor();
  const specialists = useSpecialists();
  const [picked, setPicked] = useState<string>();
  const [pointed, setPointed] = useState<string>();
  const { map, connected } = useKnowledgeMap(picked);
  const [paused, setPaused] = useState(false);
  const small = useIsMobile();
  const wide = useWide();
  const [filters, setFilters] = useState<PageFilters>({ writtenBy: 'all' });
  const [selectedId, setSelectedId] = useState<string>();
  const [question, setQuestion] = useState('');
  const search = useKnowledgeSearch(question);
  const { details, failed, reload } = usePageDetails(selectedId, map);
  // Text being edited, by page: opening another page keeps it.
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});

  const pages = map?.pages ?? NO_PAGES;
  const totals = map?.totals;
  const topics = totals?.topics ?? NO_TOPICS;
  const readers = totals?.agents ?? NO_READERS;

  const agents = agentsOf(readers, specialists).map((agent): MapAgent & { openId?: string } => {
    const { pages: count = 0, last } = readers.find((r) => r.id === agent.id) ?? {};
    const open = openPage(pages, monitor.cards, agent.id);
    return {
      ...agent,
      ...agentState(monitor.cards, agent.id, monitor.connected),
      pages: count,
      ...(last ? { last } : {}),
      ...(open ? { open: open.name, openId: open.id } : {}),
    };
  });
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? capital(id);
  const pickedAgent = agents.find((a) => a.id === picked);

  const around = mostRead(
    agents,
    small ? MOST.smallAgents : MOST.agents,
    (a) => readers.find((r) => r.id === a.id)?.count ?? 0,
    (a) => a.id === picked,
  );
  const ids = around.map((a) => a.id).join('\n');
  // Agents keep their places while reads come in: only another set of agents moves them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` stands for `around`
  const order = useMemo(
    () =>
      seatOrder(
        ids.split('\n'),
        pages.map((p) => ({
          reads: Object.fromEntries(Object.entries(p.opens).map(([id, o]) => [id, o.count])),
        })),
      ),
    [ids, pages.length > 0],
  );
  const standing = order.flatMap((id) => around.find((a) => a.id === id) ?? []);
  const looks = useApartLooks(around.map((a) => a.id));

  // By the minute, so the clock alone does not place every page again each second.
  const now = Math.floor(monitor.now / 60_000) * 60_000;
  const matching = useMemo(
    () => pages.filter((p) => matches(p, now, filters)),
    [pages, now, filters],
  );
  const shown = useMemo(
    () =>
      mostRead(matching, small ? MOST.smallPages : MOST.pages, readsOf, (p) => p.id === selectedId),
    [matching, small, selectedId],
  );

  const linked = useMemo(() => {
    const all = new Set<string>();
    for (const { from, to } of map?.links ?? []) {
      if (from === selectedId) all.add(to);
      if (to === selectedId) all.add(from);
    }
    all.delete(selectedId ?? '');
    return all;
  }, [map?.links, selectedId]);

  // By name first, also for pages no agent finds (made-up ones), then what agents would
  // find. A page once, though a note on it can match as well.
  const foundPages = useMemo(() => {
    if (search.kind !== 'done') return [];
    const asked = question.trim().toLowerCase();
    const named = pages.filter((p) => p.name.toLowerCase().includes(asked));
    const hits = search.hits.map((h) => ({ id: h.pageId, name: h.name }));
    return [...new Map([...named, ...hits].map(({ id, name }) => [id, { id, name }])).values()];
  }, [search, question, pages]);
  const found = useMemo(
    () => (search.kind === 'done' ? new Set(foundPages.map((p) => p.id)) : undefined),
    [search.kind, foundPages],
  );

  // What stands out: what is pointed at, else the open page, what was found, the picked agent.
  const onMap = shown.some((p) => p.id === selectedId);
  const only = pointed ?? (onMap || found ? undefined : picked);
  const lit = useMemo(() => {
    if (only) return new Set(shown.filter((p) => p.opens[only]?.count).map((p) => p.id));
    if (selectedId && onMap) return new Set([selectedId, ...linked]);
    return found;
  }, [only, shown, selectedId, onMap, linked, found]);

  const topicOf = (page: MapPage) =>
    (page.topicId && topics.find((t) => t.id === page.topicId)?.name) || NO_TOPIC;
  const writerName = (author: string) => {
    const writer = writerOf(author);
    if (writer.kind !== 'agent') return writer.kind === 'person' ? 'A person' : 'A folder';
    return nameOf(writer.id);
  };
  const describe = (page: MapPage): string[] => {
    const by = readersOf(page).map(nameOf);
    const behind = behindOn(page).map(nameOf);
    return [
      topicOf(page),
      by.length ? `Read by ${listed(by)}` : 'Nobody reads it',
      ...(behind.length ? [`Changed since ${listed(behind)} read it`] : []),
    ];
  };

  // A large map may not have it loaded.
  const selected = pages.find((p) => p.id === selectedId) ?? details?.page;
  const pick = (id: string | undefined) => {
    setPicked(id);
    setSelectedId(undefined);
  };
  const close = (focus: boolean) => {
    const id = selectedId;
    setSelectedId(undefined);
    if (!focus) return;
    // Back to the page it was opened from.
    document.querySelector<HTMLElement>(`[data-page-id="${id}"]`)?.focus();
  };

  return (
    <AgentLooks.Provider value={looks}>
      <div
        className={cn(
          'flex min-h-dvh w-full flex-col lg:grid lg:h-dvh lg:min-h-[600px] lg:grid-rows-[minmax(0,1fr)]',
          selected && wide
            ? 'lg:grid-cols-[272px_minmax(0,1fr)_400px]'
            : 'lg:grid-cols-[272px_minmax(0,1fr)]',
          className,
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-1.5 pt-3 lg:gap-3 lg:border-r lg:pt-4 lg:pb-3">
          <header className="flex items-center gap-0.5 pr-2 pl-4 lg:pl-5">
            <h1 className="mr-auto font-semibold text-[25px] leading-tight lg:text-[22px] tracking-tight">
              Knowledge
            </h1>
            <nav aria-label="Other pages" className="flex">
              <Link href="/" className={navLink}>
                Chat
              </Link>
              <Link href="/monitor" className={navLink}>
                Monitor
              </Link>
            </nav>
          </header>
          {Boolean(totals?.pages) && (
            <AgentList
              agents={agents}
              pages={totals?.pages ?? 0}
              picked={picked}
              still={paused}
              onPick={pick}
              onPoint={setPointed}
            />
          )}
        </div>

        <section
          aria-label="Map"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pt-2 pb-3 lg:px-5 lg:pt-4"
        >
          {!totals ? (
            <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">
              Connecting to the knowledge map…
            </p>
          ) : (
            <>
              {totals.pages > 0 && (
                <div className="flex items-center gap-2">
                  <SearchBox question={question} onAsk={setQuestion} />
                  <FilterButton filters={filters} onChange={setFilters} />
                  <button
                    type="button"
                    aria-label="Pause motion"
                    title="Pause motion"
                    aria-pressed={paused}
                    onClick={() => setPaused((p) => !p)}
                    className="ml-auto inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-zinc-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 motion-reduce:hidden dark:bg-zinc-800"
                  >
                    {paused ? (
                      <PlayIcon aria-hidden className="size-4" />
                    ) : (
                      <PauseIcon aria-hidden className="size-4" />
                    )}
                  </button>
                </div>
              )}
              {!connected && (
                <p role="status" className="text-orange-800 text-sm dark:text-orange-400">
                  Connection lost. The map may be out of date until it is back.
                </p>
              )}
              {totals.pages === 0 ? (
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  No pages yet. Agents fill this map as they work: each page one of them writes
                  shows up here.
                </p>
              ) : (
                <>
                  <MapLead
                    pages={shown}
                    agents={agents}
                    around={around.length}
                    picked={pickedAgent}
                    selected={selected}
                    nameOf={nameOf}
                  />
                  {totals.test > 0 && (
                    <p className="text-amber-900 text-sm dark:text-amber-300">
                      Showing test data: {totals.test} of these {totals.pages.toLocaleString()}{' '}
                      pages are made up. Agents never see them.
                    </p>
                  )}
                  {!map.loading &&
                    shown.length > 0 &&
                    (map.large || shown.length < matching.length) && (
                      <p className="text-sm text-zinc-600 dark:text-zinc-300">
                        Showing the {shown.length} pages {pickedAgent?.name ?? 'your agents'}{' '}
                        {pickedAgent ? 'reads' : 'read'} most, of{' '}
                        {(map.large ? totals.pages : matching.length).toLocaleString()} in all.
                        Search finds the others.
                      </p>
                    )}
                  <SearchResults
                    search={search}
                    found={foundPages}
                    hidden={foundPages.filter((p) => !shown.some((s) => s.id === p.id)).length}
                    onSelect={setSelectedId}
                  />
                  {shown.length === 0 && (map.loading || !map.large || pages.length > 0) ? (
                    <p role="status" className="py-10 text-center text-sm">
                      {map.loading ? 'Loading the pages…' : 'No pages match these filters.'}
                    </p>
                  ) : (
                    <EveryoneMap
                      agents={standing}
                      pages={shown}
                      small={small}
                      lit={lit}
                      only={only}
                      picked={picked}
                      selectedId={selectedId}
                      linked={linked}
                      found={found}
                      still={paused}
                      describe={describe}
                      onSelect={setSelectedId}
                      onPick={(id) => pick(id === picked ? undefined : id)}
                      onPoint={setPointed}
                    />
                  )}
                </>
              )}
            </>
          )}
        </section>

        <OpenPage
          page={selected}
          topic={selected ? topicOf(selected) : ''}
          wide={wide}
          onClose={close}
        >
          {selected && (
            <PageDetailsView
              page={selected}
              details={details}
              failed={failed}
              topics={topics}
              pages={pages}
              nameOf={writerName}
              onSelect={setSelectedId}
              draft={drafts[selected.id]}
              onDraft={(draft) => setDrafts((all) => ({ ...all, [selected.id]: draft }))}
              reload={reload}
              onDeleted={() => {
                setSelectedId(undefined);
                // Its mark is about to go, so the focus can't return there.
                document.querySelector<HTMLElement>('[type="search"]')?.focus();
              }}
            />
          )}
        </OpenPage>
      </div>
    </AgentLooks.Provider>
  );
}

/** The open page's card, in the color of the agent that reads it most. */
function OpenPage({
  page,
  ...card
}: { page: MapPage | undefined } & Omit<Parameters<typeof PageSheet>[0], 'name' | 'color'>) {
  const color = useTopColor(page);
  return <PageSheet name={page?.name} color={color} {...card} />;
}
