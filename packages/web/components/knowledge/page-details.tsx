'use client';

import type { MouseEvent, ReactNode } from 'react';
import { ChatMarkdown } from '@/components/chat/chat-markdown';
import { PageEditor } from '@/components/knowledge/page-editor';
import { PageMark } from '@/components/knowledge/page-marks';
import { pageIdOf, withPageLinks } from '@/lib/agent-controller/knowledge-pages';
import { topicColors } from '@/lib/agent-controller/knowledge-topics';
import type { Draft } from '@/lib/agent-controller/page-edits';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import type { MapThread, PageDetails } from '@/lib/agent-controller/use-page-details';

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

const small = 'text-xs text-zinc-600 dark:text-zinc-300';
const link =
  'rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring';

function ThreadLink({ thread }: { thread: MapThread | undefined }) {
  if (!thread) return null;
  return (
    <>
      {' · '}
      <a href={`/#thread=${encodeURIComponent(thread.id)}`} className={link}>
        {thread.title || 'Untitled chat'}
      </a>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t pt-3">
      <h3 className="mb-2 font-semibold text-sm">{title}</h3>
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
  pages,
  topic,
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
  /** Every page on the map, to name the linked ones. */
  pages: MapPage[];
  topic: string;
  /** How the agent in the middle opened it, in words. */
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
  const byId = new Map(pages.map((p) => [p.id, p]));
  const colorOf = topicColors(pages);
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
    <ul className="flex flex-col">
      {ids.flatMap((id) => {
        const to = byId.get(id);
        return to
          ? [
              <li key={id}>
                <button
                  type="button"
                  onClick={() => onSelect(id)}
                  className="flex min-h-8 w-full items-center gap-2 rounded-md px-1 text-left text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-4 shrink-0">
                    <PageMark color={colorOf(to.topicId)} r={13} opened />
                  </svg>
                  {to.name}
                </button>
              </li>,
            ]
          : [];
      })}
    </ul>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: catches clicks on the links inside, which stay real links
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on a link is a click
    <div onClick={onClick} className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1">
        <p className={small}>{topic}</p>
        <p className={small}>
          {opened}. {page.test ? 'This page is made up.' : null}
        </p>
      </div>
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
            pages={pages}
            draft={draft}
            onDraft={onDraft}
            reload={reload}
            onDeleted={onDeleted}
            nameOf={nameOf}
            markdown={markdown}
          />
          {details.notes.length > 0 && (
            <Section title="Notes">
              <ul className="flex flex-col gap-3">
                {details.notes.map((note) => (
                  <li key={note.id}>
                    {markdown(note.text)}
                    <p className={small}>
                      {nameOf(note.by)} · {when(note.at)}
                      <ThreadLink thread={note.thread} />
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {details.linksTo.length > 0 && (
            <Section title="Links to">{pageLinks(details.linksTo)}</Section>
          )}
          {details.linkedFrom.length > 0 && (
            <Section title="Linked from">{pageLinks(details.linkedFrom)}</Section>
          )}
          {details.mentions.length > 0 && (
            <Section title="Mentioned in notes on">
              <ul className="flex flex-col gap-3">
                {details.mentions.map((note) => (
                  <li key={note.id}>
                    {pageLinks([note.pageId])}
                    <div className="pl-1">{markdown(note.text)}</div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Changes">
            <ul className="flex flex-col gap-1.5">
              {details.changes.map((change) => (
                <li key={change.id}>
                  {nameOf(change.by)} {actionText(change.action)}
                  <span className={small}>
                    {' · '}
                    {when(change.at)}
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
