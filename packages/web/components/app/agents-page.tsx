'use client';

import { BellIcon, BellOffIcon, PauseIcon, PlayIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AgentRow } from '@/components/app/agent-row';
import { AgentStory, type Answer, isAnswered, type Way } from '@/components/app/agent-story';
import { PageName } from '@/components/app/app-frame';
import { useReducedMotion } from '@/components/monitor/agent-monitor';
import {
  countsOf,
  type Line,
  lineUp,
  sameLine,
  stepsOf,
  storyAgents,
} from '@/lib/agent-controller/agent-stories';
import {
  useMonitorAlerts,
  useSeen,
  useThreadCosts,
  useTitleCount,
} from '@/lib/agent-controller/monitor-extras';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import { useAgentMonitor } from '@/lib/agent-controller/use-agent-monitor';
import { useCardActions } from '@/lib/agent-controller/use-card-actions';
import { useKnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

const iconButton =
  'grid size-11 flex-none place-items-center rounded-xl bg-muted hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:opacity-60 lg:order-1';

/**
 * Every agent as a face in one row, and one agent's story under it (bead
 * mastra-chat-kit-m7r.19). The page fills the window and never scrolls down, however many
 * agents there are.
 */
export function AgentsPage() {
  const { loaded, connected, announcement, now, refreshThreads, refreshSignal, ...monitor } =
    useAgentMonitor();
  const { map } = useKnowledgeMap();
  const specialists = useSpecialists();
  const seen = useSeen();
  const costs = useThreadCosts(refreshSignal);
  const { alerts, toggleAlerts } = useMonitorAlerts(monitor.cards);
  const [error, setError] = useState('');
  const actions = useCardActions({ onError: setError, onChanged: refreshThreads });

  // Without a connection every card says No signal. The last ones that were known stay, so a
  // reconnect does not take away what the person is reading; the page says they may be old.
  const [known, setKnown] = useState(monitor.cards);
  if (connected && known !== monitor.cards) setKnown(monitor.cards);
  const cards = connected ? monitor.cards : known;
  useTitleCount(cards.filter((c) => c.status === 'needs-you').length);

  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const still = paused || reduced;

  const agents = storyAgents(cards, specialists, seen);
  const [line, setLine] = useState<Line>();
  const [open, setOpen] = useState<{ id: string; step?: string; from?: string }>();
  const [answer, setAnswer] = useState<Answer>();
  const nextLine = line || (loaded && connected) ? lineUp(line, agents) : undefined;
  if (nextLine && !sameLine(line, nextLine)) setLine(nextLine);
  const byId = new Map(agents.map((a) => [a.id, a]));
  const row = (nextLine?.ids ?? []).flatMap((id) => byId.get(id) ?? []);

  const stepsFor = (id: string, step?: string) => {
    const agent = byId.get(id);
    const reads = Boolean(map?.totals.agents.some((a) => a.id === id && a.pages > 0));
    return agent ? stepsOf(agent, { seen, reads, open: step }) : [];
  };
  const agent = (open && byId.get(open.id)) ?? row[0];
  const steps = agent ? stepsFor(agent.id, open?.step) : [];
  const step = steps.find((s) => s.id === open?.step) ?? steps[0];
  // What is open is kept by its name, so that nothing new takes its place.
  if (agent && (open?.id !== agent.id || (step && open.step !== step.id))) {
    setOpen({
      ...(open?.id === agent.id ? open : {}),
      id: agent.id,
      ...(step ? { step: step.id } : {}),
    });
  }

  const [query, setQuery] = useState('');
  const asked = query.trim().toLowerCase();
  const found = asked ? row.filter((a) => a.name.toLowerCase().includes(asked)) : row;

  const heading = useRef<HTMLHeadingElement>(null);
  /** Said to a screen reader when the person turns the story with an arrow. */
  const [turned, setTurned] = useState('');
  const openAgent = useCallback((id: string, face?: HTMLElement) => {
    const box = face?.closest('ul')?.getBoundingClientRect();
    const at = face?.getBoundingClientRect();
    setOpen({
      id,
      from: box && at ? `${Math.round((at.left + at.right) / 2 - box.left)}px` : '50%',
    });
    setAnswer(undefined);
    setTurned('');
    // From the row the keyboard goes on in the story.
    if (face) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }, []);
  const openStep = (id: string) => {
    setAnswer(undefined);
    if (agent) setOpen({ id: agent.id, step: id });
  };

  const turn = (by: 1 | -1): Way | undefined => {
    if (!agent) return undefined;
    const word = by === 1 ? 'Next' : 'Back';
    const to = steps[steps.findIndex((s) => s.id === step?.id) + by];
    if (step && to) {
      const what = to.card ? `${to.name}, ${to.card.title}` : to.name;
      return {
        label: `${word}: ${what}`,
        go: () => {
          openStep(to.id);
          setTurned(what);
        },
      };
    }
    const other = row[row.indexOf(agent) + by];
    if (!other) return undefined;
    return {
      label: `${word}: ${other.name}`,
      go: () => {
        openAgent(other.id);
        setTurned(other.name);
      },
    };
  };
  const before = turn(-1);
  const after = turn(1);

  // After an answer: the same agent's next question, else the next agent that waits.
  const nextWaiting = ((): Way | undefined => {
    const more = steps.find(
      (s) => s.card?.status === 'needs-you' && s.id !== step?.id && !isAnswered(s.card, answer),
    );
    if (more) return { label: 'Next question', go: () => openStep(more.id) };
    const other = row.find((a) => a !== agent && a.ring === 'waiting');
    return other && { label: `Next: ${other.name}`, go: () => openAgent(other.id) };
  })();

  // The arrow keys turn the story from anywhere on the page but a text field.
  const page = useRef<HTMLDivElement>(null);
  const ways = useRef({ before, after });
  useEffect(() => {
    ways.current = { before, after };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const at = e.target as HTMLElement;
      if (at !== document.body && !page.current?.contains(at)) return;
      if (at.matches('input, textarea, select, [contenteditable]')) return;
      const way =
        e.key === 'ArrowRight'
          ? ways.current.after
          : e.key === 'ArrowLeft'
            ? ways.current.before
            : undefined;
      if (!way) return;
      e.preventDefault();
      way.go();
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, []);

  const { waiting, failed, working } = countsOf(agents);
  return (
    <div
      ref={page}
      className="flex min-h-[520px] flex-1 flex-col gap-2 p-2.5 md:gap-2.5 md:px-[18px] md:pt-3.5 md:pb-[18px]"
    >
      <header className="flex flex-wrap items-center gap-2 md:gap-x-3">
        <PageName>Agents</PageName>
        <input
          type="search"
          aria-label="Find an agent"
          placeholder="Find an agent"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('');
            const first = found[0];
            if (e.key !== 'Enter' || !first) return;
            openAgent(first.id);
            setTurned(first.name);
          }}
          className="h-11 min-w-0 flex-1 rounded-xl bg-muted px-3.5 placeholder:text-zinc-600 focus-visible:outline-2 focus-visible:outline-ring lg:order-1 lg:w-[220px] lg:flex-none dark:placeholder:text-zinc-300"
        />
        <button
          type="button"
          aria-pressed={paused}
          aria-label="Pause motion"
          title={paused ? 'Play motion' : 'Pause motion'}
          onClick={() => setPaused((p) => !p)}
          className={iconButton}
        >
          {paused ? (
            <PlayIcon aria-hidden className="size-4 fill-current" />
          ) : (
            <PauseIcon aria-hidden className="size-4 fill-current" />
          )}
        </button>
        <p
          data-counts
          className="min-w-0 flex-1 pl-1.5 text-zinc-600 max-lg:basis-[calc(100%-60px)] max-md:text-[15px] max-md:leading-tight dark:text-zinc-300"
        >
          {!nextLine ? (
            'Connecting…'
          ) : !connected ? (
            'Connection lost. This may be out of date until it is back.'
          ) : (
            <>
              {waiting > 0 && (
                <>
                  <b className="font-semibold text-foreground">{waiting} waiting on you</b>,{' '}
                </>
              )}
              {failed > 0 && (
                <>
                  <b className="font-semibold text-foreground">{failed} failed</b>,{' '}
                </>
              )}
              {working} of {agents.length} working
            </>
          )}
        </p>
        {alerts !== 'unsupported' && (
          <button
            type="button"
            aria-pressed={alerts === 'on'}
            aria-label="Alerts"
            disabled={alerts === 'blocked'}
            onClick={toggleAlerts}
            title={
              alerts === 'blocked'
                ? 'Notifications are blocked for this site in the browser settings.'
                : 'Notify me when an agent needs me or fails while this tab is in the background.'
            }
            className={cn(iconButton, 'max-md:size-9')}
          >
            {alerts === 'on' ? (
              <BellIcon aria-hidden className="size-4" />
            ) : (
              <BellOffIcon aria-hidden className="size-4" />
            )}
          </button>
        )}
      </header>

      {/* Status changes are read here, polite, never moving focus. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <p aria-live="polite" className="sr-only">
        {turned}
      </p>
      {error && (
        <p role="alert" className="text-red-700 text-sm dark:text-red-400">
          {error}
        </p>
      )}
      {nextLine && agent && (
        <>
          {found.length > 0 ? (
            <AgentRow
              agents={found}
              openId={agent.id}
              still={still || !connected}
              onOpen={openAgent}
            />
          ) : (
            <p className="flex-none py-4 pl-1.5">No agent has that name.</p>
          )}
          <AgentStory
            agent={agent}
            steps={steps}
            step={step}
            answer={answer}
            from={open?.from}
            still={still}
            connected={connected}
            seen={seen}
            costs={costs}
            map={map}
            now={now}
            actions={actions}
            heading={heading}
            before={before}
            after={after}
            nextWaiting={nextWaiting}
            onStep={openStep}
            onAnswer={(said) => {
              setError('');
              setAnswer(said);
            }}
          />
        </>
      )}
    </div>
  );
}
