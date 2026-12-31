'use client';

import type { MouseEvent, ReactNode } from 'react';
import { ChatMarkdown } from '@/components/chat/chat-markdown';
import { PageEditor } from '@/components/knowledge/page-editor';
import { PageMark } from '@/components/knowledge/page-marks';
import { small } from '@/components/knowledge/page-style';
import { topicClass } from '@/components/knowledge/topic-colors';
import { WriterFace } from '@/components/knowledge/writer-face';
import { AgentFace } from '@/components/monitor/agent-face';
import { pageIdOf, withPageLinks } from '@/lib/agent-controller/knowledge-pages';
import type { Draft } from '@/lib/agent-controller/page-edits';
import type { MapPage, MapTopic } from '@/lib/agent-controller/use-knowledge-map';
import type { MapThread, PageDetails } from '@/lib/agent-controller/use-page-details';
import { cn } from '@/lib/utils';

/** Mastra's activity actions (KnowledgePageActivityAction, core 1.91) in plain words. */
const ACTION: Record<string, string> = {
  'page-created': 'wrote the page',
  'page-updated': 'changed the page',
  'page-moved': 'moved the page',
  'page-merged': 'merged a page into it',
  'page-deleted': 'deleted the page',
  'note-added': 'added a note',
  'note-restamped': 'changed who sees a note',
  'note-removed': 'removed a note',
  'note-restored': 'restored a note',
  'pin-added': 'pinned the page',
  'pin-removed': 'unpinned the page',
};
const actionText = (action: string) => ACTION[action] ?? action.replaceAll('-', ' ');

/** "today at 3:04 PM", "Dec 12", or with the year when it is another one. */
export function when(at: number): string {
  const day = new Date(at);
  const today = new Date();
  const time = day.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (day.toDateString() === today.toDateString()) return `today at ${time}`;
  const year = day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' as const };
  return day.toLocaleDateString([], { month: 'short', day: 'numeric', ...year });
}

const link =
  'rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring';

function ThreadLink({ thread }: { thread: MapThread | undefined }) {
  if (!thread) return null;
  return (
    <>
      {' in '}
      <a href={`/#thread=${encodeURIComponent(thread.id)}`} className={link}>
        {thread.title || 'Untitled chat'}
      </a>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t pt-5">
      <h3 className="mb-3 font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/**
 * One page, opened from the map (bead mastra-chat-kit-m7r.5): its text, notes, links both
 * ways, and every change with who made it and the conversation it was made in.
 */
export function PageDetailsView({
  page,
  details,
  failed,
  topics,
  pages: loaded,
  colorOf,
  agentId,
  opened,
  nameOf,
  onSelect,
  draft,
  onDraft,
  reload,
  onDeleted,
}: {
  page: MapPage;
  details: PageDetails | undefined;
  failed: boolean;
  /** Every topic of the map. */
  topics: MapTopic[];
  /** The pages on the map. */
  pages: MapPage[];
  /** From `topicColors`. */
  colorOf: (topicId: string | undefined) => number;
  /** The agent in the middle. */
  agentId: string;
  /** How that agent read it, in words. */
  opened: string;
  /** "Writer", "A person", "A folder", for an author. */
  nameOf: (author: string) => string;
  onSelect: (id: string) => void;
  /** Text of this page being edited. */
  draft: Draft | undefined;
  onDraft: (draft: Draft | undefined) => void;
  reload: () => Promise<PageDetails | undefined>;
  onDeleted: () => void;
}) {
  // The map's own copy of a page is the newer one.
  const byId = new Map([...(details?.related ?? []), ...loaded].map((p) => [p.id, p]));
  const pages = [...byId.values()];
  // A link in the text to another page opens that page here.
  const onClick = (e: MouseEvent) => {
    const id = pageIdOf((e.target as Element).closest('a')?.getAttribute('href'));
    if (!id) return;
    e.preventDefault();
    onSelect(id);
  };
  const markdown = (text: string) => (
    <ChatMarkdown>{withPageLinks(text, pages, page)}</ChatMarkdown>
  );
  const pageLinks = (ids: string[]) => (
    <ul className="flex flex-wrap gap-2">
      {ids.flatMap((id) => {
        const to = byId.get(id);
        return to
          ? [
              <li key={id} className={topicClass(colorOf(to.topicId))}>
                <button
                  type="button"
                  onClick={() => onSelect(id)}
                  className="flex min-h-10 items-center gap-2 rounded-xl bg-[color-mix(in_oklab,var(--topic)_13%,var(--card))] py-1 pr-3.5 pl-3 text-left text-[15px] hover:bg-[color-mix(in_oklab,var(--topic)_22%,var(--card))] focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                >
                  <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-3.5 shrink-0">
                    <PageMark
                      color={colorOf(to.topicId)}
                      r={12}
                      opened={Boolean(to.opens[agentId]?.count)}
                    />
                  </svg>
                  {to.name}
                </button>
              </li>,
            ]
          : [];
      })}
    </ul>
  );
  const linked = details ? [...new Set([...details.linksTo, ...details.linkedFrom])] : [];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: catches clicks on the links inside, which stay real links
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click
    <div onClick={onClick} className="flex flex-col gap-5">
      {failed ? (
        <p role="alert" className="text-red-700 dark:text-red-400">
          Could not load this page.
        </p>
      ) : !details ? (
        <p role="status" className={small}>
          Loading the page…
        </p>
      ) : (
        <>
          <PageEditor
            key={page.id}
            page={page}
            details={details}
            topics={topics}
            pages={pages}
            draft={draft}
            onDraft={onDraft}
            reload={reload}
            onDeleted={onDeleted}
            nameOf={nameOf}
            markdown={markdown}
          />
          <div className="flex items-center gap-3 border-t pt-5 text-[15px]">
            <AgentFace agentId={agentId} className="size-8" />
            <p>
              {opened}.{page.test && ' This page is made up.'}
            </p>
          </div>
          {details.notes.length > 0 && (
            <Section title="Notes">
              <ul className="flex flex-col gap-3.5">
                {details.notes.map((note) => (
                  <li
                    key={note.id}
                    className="grid grid-cols-[2rem_minmax(0,1fr)] gap-3 text-[15px]"
                  >
                    <WriterFace author={note.by} />
                    <div className="[&>div]:h-auto">
                      {markdown(note.text)}
                      <p className={small}>
                        {nameOf(note.by)}, {when(note.at)}
                        <ThreadLink thread={note.thread} />
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {linked.length > 0 && (
            <Section title="Linked pages">
              {pageLinks(linked)}
              {details.linkedFromTotal > details.linkedFrom.length && (
                <p className={cn(small, 'mt-2')}>
                  And {(details.linkedFromTotal - details.linkedFrom.length).toLocaleString()} more
                  that link to this page.
                </p>
              )}
            </Section>
          )}
          {details.mentions.length > 0 && (
            <Section title="Mentioned in notes on">
              <ul className="flex flex-col gap-3">
                {details.mentions.map((note) => (
                  <li key={note.id}>
                    {pageLinks([note.pageId])}
                    <div className="pt-1.5 text-[15px]">{markdown(note.text)}</div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Changes">
            <ul className="flex flex-col gap-2 text-[15px]">
              {details.changes.map((change) => (
                <li key={change.id}>
                  {nameOf(change.by)} {actionText(change.action)}
                  <span className={small}>
                    , {when(change.at)}
                    <ThreadLink thread={change.thread} />
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </div>
  );
}
