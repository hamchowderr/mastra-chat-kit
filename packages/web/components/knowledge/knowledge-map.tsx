'use client';

import { PauseIcon, PlayIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  KnowledgeCircle,
  PageMark,
  type Writer,
  writerOf,
} from '@/components/knowledge/knowledge-circle';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import {
  type Circle,
  type CircleMark,
  circleOf,
  openPage,
  runsOf,
  shareText,
} from '@/lib/agent-controller/knowledge-circle';
import { useSpecialists } from '@/lib/agent-controller/specialists';
import {
  type MonitorCard,
  type MonitorStatus,
  useAgentMonitor,
} from '@/lib/agent-controller/use-agent-monitor';
import { type MapPage, useKnowledgeMap } from '@/lib/agent-controller/use-knowledge-map';
import { cn } from '@/lib/utils';

export type MapAgent = { id: string; name: string };

/** The agents to pick from: the chat, the specialists, and any other that opened a page. */
export function agentsOf(pages: MapPage[], specialists: MapAgent[]): MapAgent[] {
  const names = new Map([['chat', 'Chat'], ...specialists.map((s) => [s.id, s.name] as const)]);
  for (const page of pages) {
    for (const id of Object.keys(page.opens)) {
      if (!names.has(id)) names.set(id, id.charAt(0).toUpperCase() + id.slice(1));
    }
  }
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

function when(at: number): string {
  const day = new Date(at);
  const today = new Date();
  const time = day.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (day.toDateString() === today.toDateString()) return `today at ${time}`;
  const year = day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const };
  return day.toLocaleDateString([], { month: 'short', day: 'numeric', ...year });
}

/** The sentence above the drawing: what took the most of the agent's opens, and what got none. */
function Lead({
  circle,
  agent,
  open,
}: {
  circle: Circle;
  agent: MapAgent;
  open: MapPage | undefined;
}) {
  const topics = circle.topics.filter((t) => t.id !== undefined);
  const top = [...topics].sort((a, b) => b.opens - a.opens)[0];
  const none = topics.filter((t) => !t.opens);
  const opened = circle.marks.some((m) => m.opens);
  return (
    <p className="text-sm text-zinc-600 sm:text-base dark:text-zinc-300" aria-live="polite">
      {!opened ? (
        <b className="font-semibold text-foreground">{agent.name} has not opened a page yet.</b>
      ) : top?.opens ? (
        <b className="font-semibold text-foreground">
          {top.name} took {shareText(top)} of {agent.name}’s page opens.
        </b>
      ) : null}
      {opened && none.length > 0 && (
        <>
          {' '}
          {none.length > 2 ? `${none.length} topics` : none.map((t) => t.name).join(' and ')} got
          none.
        </>
      )}
      {open && (
        <>
          {' '}
          {agent.name} has “{open.name}” open now.
        </>
      )}
    </p>
  );
}

const KEY: { writer: Writer; opened: boolean; text: string }[] = [
  {
    writer: { kind: 'agent', id: 'chat' },
    opened: true,
    text: 'Written by an agent, in its color',
  },
  { writer: { kind: 'person' }, opened: true, text: 'Written by a person' },
  { writer: { kind: 'source' }, opened: true, text: 'Copied from a folder' },
  { writer: { kind: 'source' }, opened: false, text: 'Never opened by this agent' },
];

/**
 * The knowledge map (bead mastra-chat-kit-m7r.4): what the agents know, around one agent at
 * a time. Live: `useKnowledgeMap` for the pages, `useAgentMonitor` for the agent's status.
 */
export function KnowledgeMap({ className }: { className?: string }) {
  const { map, connected } = useKnowledgeMap();
  const monitor = useAgentMonitor();
  const specialists = useSpecialists();
  const [agentId, setAgentId] = useState('chat');
  const [paused, setPaused] = useState(false);

  const pages = map?.pages;
  const agents = useMemo(() => agentsOf(pages ?? [], specialists), [pages, specialists]);
  const agent = agents.find((a) => a.id === agentId) ?? { id: 'chat', name: 'Chat' };
  const circle = useMemo(
    () => circleOf(pages ?? [], agent.id, monitor.now),
    [pages, agent.id, monitor.now],
  );
  const open = pages && openPage(pages, monitor.cards, agent.id);
  const testPages = pages?.filter((p) => p.test).length ?? 0;

  const topicNames = new Map(circle.topics.map((t) => [t.id, t.name]));
  const describe = ({ page, opens, last }: CircleMark): string[] => {
    const writer = writerOf(page.updatedBy);
    return [
      topicNames.get(page.topicId) ?? '',
      last === undefined
        ? `${agent.name} never opened it`
        : `${agent.name} opened it ${opens === 1 ? 'once' : `${opens} times`}, last ${when(last)}`,
      writer.kind === 'agent'
        ? `Written by ${agents.find((a) => a.id === writer.id)?.name ?? writer.id}`
        : writer.kind === 'person'
          ? 'Written by a person'
          : 'Copied from a folder',
    ];
  };

  return (
    <div className={cn('mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6', className)}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-xl">Knowledge</h1>
        <button
          type="button"
          aria-pressed={paused}
          onClick={() => setPaused((p) => !p)}
          className="inline-flex min-h-6 items-center gap-1 rounded-md border bg-background px-2.5 py-1.5 font-medium text-sm focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 motion-reduce:hidden"
        >
          {paused ? (
            <PlayIcon aria-hidden className="size-4" />
          ) : (
            <PauseIcon aria-hidden className="size-4" />
          )}
          {paused ? 'Play motion' : 'Pause motion'}
        </button>
      </header>

      {!pages ? (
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
          {pages.length === 0 ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-300">
              No pages yet. Agents fill this map as they work: each page one of them writes shows up
              here.
            </p>
          ) : (
            <>
              <fieldset className="flex flex-wrap gap-1 self-start rounded-lg border p-1">
                <legend className="sr-only">Agent in the middle</legend>
                {agents.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={a.id === agent.id}
                    onClick={() => setAgentId(a.id)}
                    className={cn(
                      'inline-flex min-h-9 items-center gap-2 rounded-md px-2.5 font-medium text-sm focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
                      a.id === agent.id
                        ? 'bg-accent text-accent-foreground'
                        : 'text-zinc-600 hover:text-foreground dark:text-zinc-300',
                    )}
                  >
                    <AgentAvatar
                      {...agentState(monitor.cards, a.id, monitor.connected)}
                      agentId={a.id}
                      size={28}
                      still={paused}
                    />
                    {a.name}
                  </button>
                ))}
              </fieldset>
              <Lead circle={circle} agent={agent} open={open} />
              {testPages > 0 && (
                <p className="self-start rounded-md border border-amber-600 px-2.5 py-1 text-amber-900 text-sm dark:border-amber-400 dark:text-amber-300">
                  Showing test data: {testPages} of these {pages.length} pages are made up. Agents
                  never see them.
                </p>
              )}
              <KnowledgeCircle
                circle={circle}
                agent={{ ...agent, ...agentState(monitor.cards, agent.id, monitor.connected) }}
                openId={open?.id}
                still={paused}
                describe={describe}
              />
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-zinc-600 dark:text-zinc-300">
                {KEY.map(({ writer, opened, text }) => (
                  <li key={text} className="flex items-center gap-1.5">
                    <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-5">
                      <PageMark writer={writer} r={13} opened={opened} />
                    </svg>
                    {text}
                  </li>
                ))}
                <li>Closer: opened more recently</li>
                <li>Bigger: opened more often</li>
                <li>Dotted line: the page it has open</li>
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
