'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageName } from '@/components/app/app-frame';
import { AgentSheet } from '@/components/knowledge/agent-card';
import { AgentList } from '@/components/knowledge/agent-list';
import { EveryoneMap } from '@/components/knowledge/everyone-map';
import { LookButtons, ViewSwitch } from '@/components/knowledge/look-buttons';
import {
  FilterButton,
  PauseButton,
  SearchBox,
  SearchResults,
  Tag,
} from '@/components/knowledge/map-controls';
import { MapLead } from '@/components/knowledge/map-lead';
import { MapTable } from '@/components/knowledge/map-table';
import { pagesText, type Unit } from '@/components/knowledge/map-units';
import { listName, PageList, TopicList } from '@/components/knowledge/more-list';
import { PageDetailsView, when } from '@/components/knowledge/page-details';
import { OpenPage, PageSheet } from '@/components/knowledge/page-sheet';
import { capital, useMapAgents } from '@/components/knowledge/use-map-agents';
import { useMapLight } from '@/components/knowledge/use-map-light';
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
  findPages,
  type MapPage,
  type MapReader,
  type MapTopic,
  useKnowledgeMap,
} from '@/lib/agent-controller/use-knowledge-map';
import { useTypedSearch } from '@/lib/agent-controller/use-knowledge-search';
import { usePageDetails } from '@/lib/agent-controller/use-page-details';
import { cn } from '@/lib/utils';

const NO_TOPICS: MapTopic[] = [];
const NO_READERS: MapReader[] = [];
const NO_PAGES: MapPage[] = [];

/** Too narrow or too low for a card beside the map, and for as many marks as it can have. */
const TIGHT_WINDOW = '(max-width: 1359px), (max-height: 779px)';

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

/**
 * The knowledge page (beads mastra-chat-kit-m7r.13 to .15): what the agents know, on one map with
 * all of them. Live: `useKnowledgeMap` for the pages, `useAgentMonitor` for the agents' status.
 */
export function KnowledgeMap({ className }: { className?: string }) {
  const monitor = useAgentMonitor();
  const steps = useMapSteps();
  const { pageId: selectedId, agentId: picked, withId, topicId, groupId, first, list } = steps;
  const [pointed, setPointed] = useState<string>();
  const [paused, setPaused] = useState(false);
  const [table, setTable] = useState(false);
  const small = useIsMobile();
  const wide = !useMatches(TIGHT_WINDOW);
  const tight = useMatches('(max-width: 1599px)') && picked !== undefined;
  const most = LIMITS[small ? 'small' : !wide ? 'medium' : tight ? 'beside' : 'large'];
  const [filters, setFilters] = useState<PageFilters>({ writtenBy: 'all' });

  const groupPages = groupId === undefined ? undefined : groupQuery(groupId, most.agents);
  const scope: Scope = {
    ...(picked === undefined ? {} : { agentId: picked }),
    ...(withId === undefined ? {} : { withId }),
    ...(topicId === undefined ? {} : { topicId }),
    // An agent's pages are the same ones in any group.
    ...(groupId === undefined || picked !== undefined
      ? {}
      : { group: { id: groupId, members: [], ...(groupPages ? { query: groupPages } : {}) } }),
    filters,
    ...(steps.look ? { look: steps.look } : {}),
    // The list has the most read first, also over the map by time.
    ...(steps.time && !list ? { latest: true } : {}),
  };
  const { map, view: part, connected, loading } = useKnowledgeMap(scope);
  const [question, setQuestion] = useState('');
  const { details, failed, reload } = usePageDetails(selectedId, map);
  /** On a screen without room beside the map: whether the agent's card is open. */
  const [about, setAbout] = useState(false);
  const pickAgent = (agentId: string | undefined) => {
    setAbout(false);
    steps.pickAgent(agentId);
  };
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
  const [pickedAgent, other] = [picked, withId].map((id) => agents.find((a) => a.id === id));
  // By the minute, so the clock alone does not place every page again each second.
  const now = Math.floor(monitor.now / 60_000) * 60_000;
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

  const { view, asked, marks, left, units, unitOf, looks, whole, groups, group } = useMapView({
    map,
    part,
    scope,
    first,
    groupId,
    agents,
    most,
    small,
    now,
    table,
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

  const search = useTypedSearch(question, findPages);
  const drawn = useMemo(() => new Set(marks.map((m) => m.id)), [marks]);
  const hasTopics = marks.some((m) => m.kind === 'topic');
  // Topics have no search result of their own.
  const found = useMemo(
    () =>
      search.kind === 'done' && !hasTopics
        ? new Set(search.hits.matches.map((p) => p.id))
        : undefined,
    [search, hasTopics],
  );

  const { only, lit } = useMapLight({
    marks,
    units,
    asked,
    whole,
    pointed: pointed && (unitOf.get(pointed) ?? pointed),
    selectedId,
    linked,
    found,
  });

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
    const last = steps.time && picked !== undefined && mark.page.opens[picked]?.last;
    return [
      ...(last ? [`${nameOf(picked)} read it ${when(last)}`] : []),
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
  const listOpen = Boolean(list && asked && !selected);
  const agentOpen = Boolean(pickedAgent && !selected && !listOpen && (wide || about));
  const listTopics = list === 'more' && left.length > 0;
  const openUnit = (unit: Unit) => {
    setPointed(undefined);
    if (unit.kind === 'agent') pickAgent(unit.id);
    else if (unit.kind === 'group') steps.openGroup(unit.id);
    else {
      // The next ones, and after the last the first again.
      const next = first + most.agents - 1;
      steps.showFrom(next < (group?.members.length ?? 0) ? next : 0);
    }
  };

  const names = other ? `${pickedAgent?.name} and ${other.name}` : pickedAgent?.name;
  const tags = (topic || group || (names && !wide)) && (
    <div className="flex min-w-0 flex-wrap gap-1.5">
      {names && !wide && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setAbout(true)}
          className="min-h-11 rounded-xl bg-zinc-100 px-4 font-medium focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 dark:bg-zinc-800"
        >
          About {names}
        </button>
      )}
      {group && <Tag name={group.name} onClose={() => steps.openGroup(undefined)} />}
      {topic && <Tag name={topic} onClose={() => steps.openTopic(undefined)} />}
    </div>
  );

  const pickedIds = [picked, withId].filter((id) => id !== undefined);

  return (
    <AgentLooks.Provider value={looks}>
      <div
        className={cn(
          'flex min-h-full w-full flex-col lg:grid lg:h-full lg:min-h-[560px] lg:grid-rows-[auto_minmax(0,1fr)]',
          (selected || listOpen || agentOpen) && wide
            ? 'lg:grid-cols-[minmax(0,1fr)_380px]'
            : 'lg:grid-cols-[minmax(0,1fr)]',
          className,
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-2 pt-3 lg:col-span-full lg:flex-row lg:items-center lg:gap-3 lg:border-b lg:py-2.5">
          <header className="flex shrink-0 items-center px-4 max-md:h-9 md:group-data-[list=shown]/frame:absolute lg:pr-0">
            <PageName>Knowledge</PageName>
          </header>
          {Boolean(totals?.pages) && (
            <AgentList
              agents={agents}
              groups={groups}
              group={group}
              pages={totals?.pages ?? 0}
              picked={picked}
              still={paused}
              onPick={pickAgent}
              onGroup={steps.openGroup}
              onPoint={setPointed}
            />
          )}
        </div>

        <section
          aria-label="Map"
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 pt-2 pb-3 lg:px-5 lg:pt-4"
        >
          {!totals || !view || !asked ? (
            <p role="status" className="text-sm text-zinc-600 dark:text-zinc-300">
              Connecting to the knowledge map…
            </p>
          ) : (
            <>
              {totals.pages > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <SearchBox question={question} onAsk={setQuestion} />
                  <FilterButton filters={filters} onChange={setFilters} />
                  <ViewSwitch
                    table={table}
                    onChange={(on) => {
                      setTable(on);
                      steps.showTime(false);
                    }}
                  />
                  {!small && tags}
                  <div className="ml-auto">
                    <PauseButton paused={paused} onToggle={() => setPaused((p) => !p)} />
                  </div>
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
                    asked={asked}
                    marks={marks}
                    units={units}
                    agents={agents}
                    topics={topics}
                    groups={Boolean(groups)}
                    group={group && { ...group, first }}
                    picked={pickedAgent}
                    other={other}
                    selected={selected}
                    whole={whole}
                    table={table}
                    nameOf={nameOf}
                  />
                  {!steps.time && asked.looks && (
                    <LookButtons counts={asked.looks} look={steps.look} onPick={steps.pickLook} />
                  )}
                  {totals.test > 0 && (
                    <p className="text-amber-900 text-sm dark:text-amber-300">
                      Showing test data: {totals.test} of these {totals.pages.toLocaleString()}{' '}
                      pages are made up. Agents never see them.
                    </p>
                  )}
                  <SearchResults
                    search={search}
                    drawn={hasTopics ? undefined : drawn}
                    onSelect={steps.selectPage}
                  />
                  {table ? (
                    <MapTable
                      map={map}
                      scope={{ ...scope, ...(group && scope.group ? { group } : {}) }}
                      units={units}
                      groups={units[0]?.kind === 'group' ? groups : undefined}
                      picked={pickedIds}
                      now={now}
                      still={paused}
                      onUnit={openUnit}
                      onSelect={steps.selectPage}
                      onTopic={steps.listTopic}
                    />
                  ) : marks.length === 0 ? (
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
                      time={asked.scope.latest ? now : undefined}
                      lit={lit}
                      only={only}
                      picked={pickedIds}
                      selectedId={selectedId}
                      linked={linked}
                      found={found}
                      still={paused}
                      describe={describe}
                      onOpen={openMark}
                      onUnit={openUnit}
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
          name={!listOpen ? undefined : listTopics ? 'More topics' : listName(scope, names, topic)}
          topic={
            listTopics
              ? `${left.length.toLocaleString()} topics`
              : `${pagesText(asked?.total ?? 0)}, most read first`
          }
          what="List"
          color={undefined}
          wide={wide}
          onClose={close}
        >
          {listTopics ? (
            <TopicList topics={left} onOpen={steps.openTopic} />
          ) : (
            asked && (
              <PageList
                key={queryOf(asked.scope, 0)}
                view={asked}
                large={Boolean(map?.large)}
                onSelect={steps.selectPage}
              />
            )
          )}
        </PageSheet>
        <AgentSheet
          map={map}
          agent={pickedAgent}
          other={other}
          agents={agents}
          filters={filters}
          now={now}
          open={agentOpen}
          wide={wide}
          still={paused}
          time={Boolean(steps.time)}
          onTime={(on) => {
            setAbout(false);
            setTable(false);
            steps.showTime(on);
          }}
          onCompare={(id) => {
            setAbout(false);
            steps.compareWith(id);
          }}
          onAgent={pickAgent}
          onSelect={steps.selectPage}
          onAll={steps.listAgents}
          onClose={() => (wide ? steps.leaveAgents() : setAbout(false))}
        />
      </div>
    </AgentLooks.Provider>
  );
}
