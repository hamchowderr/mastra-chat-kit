'use client';

import { PauseIcon, PlayIcon, XIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { AgentList } from '@/components/knowledge/agent-list';
import { EveryoneMap } from '@/components/knowledge/everyone-map';
import { FilterButton, SearchBox, SearchResults } from '@/components/knowledge/map-controls';
import { MapLead } from '@/components/knowledge/map-lead';
import { pagesText } from '@/components/knowledge/map-units';
import { PageList, TopicList } from '@/components/knowledge/more-list';
import { PageDetailsView } from '@/components/knowledge/page-details';
import { useTopColor } from '@/components/knowledge/page-pie';
import { PageSheet } from '@/components/knowledge/page-sheet';
import { capital, useMapAgents } from '@/components/knowledge/use-map-agents';
import { useMapSteps } from '@/components/knowledge/use-map-steps';
import { useMapView } from '@/components/knowledge/use-map-view';
import { AgentLooks } from '@/components/monitor/agent-face';
import { useIsMobile } from '@/hooks/use-mobile';
import { type PageFilters, writerOf } from '@/lib/agent-controller/knowledge-pages';
import { behindOn, listed, NO_TOPIC, readersOf } from '@/lib/agent-controller/knowledge-readers';
import {
  groupQuery,
  LIMITS,
  type Mark,
  queryOf,
  type Scope,
  topicMark,
  topicName,
} from '@/lib/agent-controller/knowledge-view';
import type { Draft } from '@/lib/agent-controller/page-edits';
import { useAgentMonitor } from '@/lib/agent-controller/use-agent-monitor';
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

/** Too narrow for a page's card beside the map. */
const NARROW = '(max-width: 1239px)';

function useMatches(media: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(media);
    const read = () => setMatches(query.matches);
    read();
    query.addEventListener('change', read);
    return () => query.removeEventListener('change', read);
  }, [media]);
  return matches;
}

const navLink =
  'inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-zinc-600 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring dark:text-zinc-300';

/** An open topic or group, with the way out of it. */
function Tag({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Close ${name}`}
      onClick={onClose}
      className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl bg-foreground px-4 font-medium text-background focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
    >
      <span className="truncate">{name}</span>
      <XIcon aria-hidden className="size-4 shrink-0" />
    </button>
  );
}

/**
 * The knowledge page (beads mastra-chat-kit-m7r.13 and .14): what the agents know, on one map with
 * all of them. Live: `useKnowledgeMap` for the pages, `useAgentMonitor` for the agents' status.
 */
export function KnowledgeMap({ className }: { className?: string }) {
  const monitor = useAgentMonitor();
  const steps = useMapSteps();
  const { pageId: selectedId, agentId: picked, topicId, groupId, first, list } = steps;
  const [pointed, setPointed] = useState<string>();
  const [paused, setPaused] = useState(false);
  const small = useIsMobile();
  const wide = !useMatches(NARROW);
  const medium = useMatches(`${NARROW}, (max-height: 719px)`);
  const most = LIMITS[small ? 'small' : medium ? 'medium' : 'large'];
  const [filters, setFilters] = useState<PageFilters>({ writtenBy: 'all' });

  const groupPages = groupId === undefined ? undefined : groupQuery(groupId, most.agents);
  const scope: Scope = {
    ...(picked === undefined ? {} : { agentId: picked }),
    ...(topicId === undefined ? {} : { topicId }),
    // An agent's pages are the same ones in any group.
    ...(groupId === undefined || picked !== undefined
      ? {}
      : { group: { id: groupId, members: [], ...(groupPages ? { query: groupPages } : {}) } }),
    filters,
  };
  const { map, view: part, connected, loading } = useKnowledgeMap(scope);
  const [question, setQuestion] = useState('');
  const search = useKnowledgeSearch(question);
  const { details, failed, reload } = usePageDetails(selectedId, map);
  // Text being edited, by page: opening another page keeps it.
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});

  const pages = map?.pages ?? NO_PAGES;
  const totals = map?.totals;
  const topics = totals?.topics ?? NO_TOPICS;
  const readers = totals?.agents ?? NO_READERS;
  const recent = map?.large?.recent;
  const agents = useMapAgents(
    readers,
    useMemo(() => (recent ? [...pages, ...recent] : pages), [pages, recent]),
    monitor,
  );
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? capital(id);
  const pickedAgent = agents.find((a) => a.id === picked);
  // A large map may not have it loaded.
  const selected = pages.find((p) => p.id === selectedId) ?? details?.page;

  const linked = useMemo(() => {
    const all = new Set(details ? [...details.linksTo, ...details.linkedFrom] : []);
    for (const { from, to } of map?.links ?? []) {
      if (from === selectedId) all.add(to);
      if (to === selectedId) all.add(from);
    }
    all.delete(selectedId ?? '');
    return all;
  }, [map?.links, selectedId, details]);

  const { view, marks, left, units, unitOf, looks, whole, groups, group } = useMapView({
    map,
    part,
    scope,
    first,
    groupId,
    agents,
    most,
    small,
    // By the minute, so the clock alone does not place every page again each second.
    now: Math.floor(monitor.now / 60_000) * 60_000,
    selected,
    linked,
    related: details?.related ?? NO_PAGES,
  });
  // The group is gone when its agents read other topics more by now.
  const { openGroup } = steps;
  const lost = groupId !== undefined && Boolean(totals) && !group;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new function each time
  useEffect(() => {
    if (lost) openGroup(undefined);
  }, [lost]);

  // By name first, also for pages no agent finds (made-up ones), then what agents would
  // find. A page once, though a note on it can match as well.
  const foundPages = useMemo(() => {
    if (search.kind !== 'done') return [];
    const asked = question.trim().toLowerCase();
    const named = pages.filter((p) => p.name.toLowerCase().includes(asked));
    const hits = search.hits.map((h) => ({ id: h.pageId, name: h.name }));
    return [...new Map([...named, ...hits].map(({ id, name }) => [id, { id, name }])).values()];
  }, [search, question, pages]);
  const drawn = useMemo(() => new Set(marks.map((m) => m.id)), [marks]);
  const hasTopics = marks.some((m) => m.kind === 'topic');
  // Topics have no search result of their own.
  const found = useMemo(
    () => (search.kind === 'done' && !hasTopics ? new Set(foundPages.map((p) => p.id)) : undefined),
    [search.kind, foundPages, hasTopics],
  );

  // What stands out: what is pointed at, else the open page, what was found, the picked agent.
  // Where the map has only the picked agent's pages, all of them do.
  const onMap = selectedId !== undefined && drawn.has(selectedId);
  const pointedUnit = pointed && (unitOf.get(pointed) ?? pointed);
  const only =
    (units.some((u) => u.id === pointedUnit) ? pointedUnit : undefined) ??
    (onMap || found || !whole ? undefined : picked);
  const lit = useMemo(() => {
    if (only) return new Set(marks.filter((m) => m.reads[only]).map((m) => m.id));
    if (selectedId && onMap) return new Set([selectedId, ...linked]);
    if (found) return found;
    if (!whole || !group) return undefined;
    return new Set(
      marks
        .filter((m) => m.kind === 'page' && group.members.some((id) => m.page.opens[id]))
        .map((m) => m.id),
    );
  }, [only, marks, selectedId, onMap, linked, found, whole, group]);

  const topicOf = (page: MapPage) =>
    (page.topicId && topics.find((t) => t.id === page.topicId)?.name) || NO_TOPIC;
  const writerName = (author: string) => {
    const writer = writerOf(author);
    if (writer.kind !== 'agent') return writer.kind === 'person' ? 'A person' : 'A folder';
    return nameOf(writer.id);
  };
  const describe = (mark: Mark): string[] => {
    if (mark.kind === 'more') return ['Open the list'];
    if (mark.kind === 'topic') {
      const by = Object.entries(mark.reads).sort(([, a], [, b]) => b - a);
      const names = by.flatMap(([id]) => units.find((u) => u.id === id)?.name ?? []);
      return [
        pagesText(mark.pages),
        ...(names.length ? [`Read most by ${listed(names.slice(0, 3))}`] : []),
        'Open the topic',
      ];
    }
    const by = readersOf(mark.page).map(nameOf);
    const behind = behindOn(mark.page).map(nameOf);
    return [
      topicOf(mark.page),
      by.length ? `Read by ${listed(by)}` : 'Nobody reads it',
      ...(behind.length ? [`Changed since ${listed(behind)} read it`] : []),
    ];
  };
  const open = agents.flatMap(({ id, openPage }) => {
    const unitId = unitOf.get(id);
    if (!openPage || !unitId) return [];
    const markId = drawn.has(openPage.id) ? openPage.id : topicMark(openPage.topicId ?? '');
    return [{ unitId, markId }];
  });
  const lines = [...new Map(open.map((o) => [`${o.unitId} ${o.markId}`, o])).values()];

  const openMark = (mark: Mark) => {
    setPointed(undefined);
    if (mark.kind === 'topic') steps.openTopic(mark.topicId);
    else if (mark.kind === 'more') steps.openList();
    else steps.selectPage(mark.id === selectedId ? undefined : mark.id);
  };
  const close = (focus: boolean) => {
    const id = selectedId ?? 'more';
    steps.back();
    if (!focus) return;
    // Back to the mark it was opened from.
    document.querySelector<HTMLElement>(`[data-mark-id="${CSS.escape(id)}"]`)?.focus();
  };
  const topic = topicId === undefined ? undefined : topicName(topics.find((t) => t.id === topicId));
  const listOpen = Boolean(list && view && !selected);

  const tags = (topic || group) && (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {group && <Tag name={group.name} onClose={() => steps.openGroup(undefined)} />}
      {topic && <Tag name={topic} onClose={() => steps.openTopic(undefined)} />}
    </div>
  );

  return (
    <AgentLooks.Provider value={looks}>
      <div
        className={cn(
          'flex min-h-dvh w-full flex-col lg:grid lg:h-dvh lg:min-h-[600px] lg:grid-rows-[minmax(0,1fr)]',
          (selected || listOpen) && wide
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
              groups={groups}
              group={group}
              pages={totals?.pages ?? 0}
              picked={picked}
              still={paused}
              onPick={steps.pickAgent}
              onGroup={steps.openGroup}
              onPoint={setPointed}
            />
          )}
        </div>

        <section
          aria-label="Map"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pt-2 pb-3 lg:px-5 lg:pt-4"
        >
          {!totals || !view ? (
            <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">
              Connecting to the knowledge map…
            </p>
          ) : (
            <>
              {totals.pages > 0 && (
                <div className="flex items-center gap-2">
                  <SearchBox question={question} onAsk={setQuestion} />
                  <FilterButton filters={filters} onChange={setFilters} />
                  {!small && tags}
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
                  {small && tags}
                  <MapLead
                    view={view}
                    marks={marks}
                    units={units}
                    agents={agents}
                    topics={topics}
                    groups={Boolean(groups)}
                    group={group && { ...group, first }}
                    picked={pickedAgent}
                    selected={selected}
                    whole={whole}
                    nameOf={nameOf}
                  />
                  {totals.test > 0 && (
                    <p className="text-amber-900 text-sm dark:text-amber-300">
                      Showing test data: {totals.test} of these {totals.pages.toLocaleString()}{' '}
                      pages are made up. Agents never see them.
                    </p>
                  )}
                  <SearchResults
                    search={search}
                    found={foundPages}
                    hidden={foundPages.filter((p) => !drawn.has(p.id)).length}
                    onSelect={steps.selectPage}
                  />
                  {marks.length === 0 ? (
                    <p role="status" className="py-10 text-center text-sm">
                      {loading
                        ? 'Loading the pages…'
                        : filters.writtenBy === 'all' && !filters.days
                          ? 'No pages to show here.'
                          : 'No pages match these filters.'}
                    </p>
                  ) : (
                    <EveryoneMap
                      units={units}
                      marks={marks}
                      open={lines}
                      small={small}
                      lit={lit}
                      only={only}
                      picked={picked}
                      selectedId={selectedId}
                      linked={linked}
                      found={found}
                      still={paused}
                      describe={describe}
                      onOpen={openMark}
                      onUnit={(unit) => {
                        setPointed(undefined);
                        if (unit.kind === 'agent') steps.pickAgent(unit.id);
                        else if (unit.kind === 'group') steps.openGroup(unit.id);
                        else {
                          // The next ones, and after the last the first again.
                          const next = first + most.agents - 1;
                          steps.showFrom(next < (group?.members.length ?? 0) ? next : 0);
                        }
                      }}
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
              onSelect={steps.selectPage}
              draft={drafts[selected.id]}
              onDraft={(draft) => setDrafts((all) => ({ ...all, [selected.id]: draft }))}
              reload={reload}
              onDeleted={() => {
                steps.selectPage(undefined);
                // Its mark is about to go, so the focus can't return there.
                document.querySelector<HTMLElement>('[type="search"]')?.focus();
              }}
            />
          )}
        </OpenPage>
        <PageSheet
          name={!listOpen ? undefined : left.length ? 'More topics' : (topic ?? 'All pages')}
          topic={
            left.length
              ? `${left.length.toLocaleString()} topics`
              : `${pagesText(view?.total ?? 0)}, most read first`
          }
          what="List"
          color={undefined}
          wide={wide}
          onClose={close}
        >
          {left.length > 0 ? (
            <TopicList topics={left} onOpen={steps.openTopic} />
          ) : (
            view && (
              <PageList
                key={queryOf(view.scope, 0)}
                view={view}
                large={Boolean(map?.large)}
                onSelect={steps.selectPage}
              />
            )
          )}
        </PageSheet>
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
