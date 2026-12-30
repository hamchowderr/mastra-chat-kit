'use client';

import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  addPageNote,
  type Draft,
  deletePage,
  type EditAnswer,
  movePageTo,
  moveTargets,
  savePageText,
} from '@/lib/agent-controller/page-edits';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import type { PageDetails } from '@/lib/agent-controller/use-page-details';

const field =
  'w-full rounded-md border bg-background px-3 py-2 text-foreground text-sm focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2';

type Form = 'note' | 'move' | 'delete';

/**
 * What a person can do with a page from the map (bead mastra-chat-kit-m7r.7): edit its text,
 * add a note, put it under another topic, delete it. Shows the page's text when it is not
 * being edited. `draft` is kept by the map, so opening another page doesn't lose it.
 */
export function PageEditor({
  page,
  details,
  pages,
  draft,
  onDraft,
  reload,
  onDeleted,
  nameOf,
  markdown,
}: {
  page: MapPage;
  details: PageDetails;
  pages: MapPage[];
  draft: Draft | undefined;
  onDraft: (draft: Draft | undefined) => void;
  reload: () => Promise<PageDetails | undefined>;
  onDeleted: () => void;
  /** "Writer", "A person", "A folder", for an author. */
  nameOf: (author: string) => string;
  markdown: (text: string) => ReactNode;
}) {
  const [form, setForm] = useState<Form>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [note, setNote] = useState('');
  const labels = useId();
  const root = useRef<HTMLDivElement>(null);
  const { version, body: text, topicId } = details.page;
  const current = topicId && topicId !== page.id ? topicId : '';
  const [target, setTarget] = useState(current);

  const open = draft ? 'text' : form;
  const before = useRef(open);
  // A form takes the focus when it opens, and gives it back to its button when it closes.
  useEffect(() => {
    if (before.current === open) return;
    const selector = open ? '[data-first]' : `[data-opens="${before.current}"]`;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
    before.current = open;
  }, [open]);

  const start = (next: Form | 'text') => {
    setError(undefined);
    setDone(undefined);
    if (next === 'text') onDraft({ text, original: text });
    else setForm(next);
    if (next === 'move') setTarget(current);
  };
  const cancel = () => {
    setError(undefined);
    setForm(undefined);
    onDraft(undefined);
  };

  /** Runs a change; `finished` says it was made. A refusal leaves the form as it is. */
  const run = async (change: () => Promise<EditAnswer>, finished: string) => {
    setBusy(true);
    setError(undefined);
    const answer = await change();
    if (answer.ok) {
      // The new text first, so the old one never shows again.
      await reload();
      setDone(finished);
      setForm(undefined);
    } else if (!answer.conflict) {
      setError(answer.error);
    }
    setBusy(false);
    return answer.ok;
  };

  /** Runs a change on the version read last, once more when only something else about the page changed. */
  const onLatest = async (
    change: (version: number) => Promise<EditAnswer>,
  ): Promise<EditAnswer> => {
    const answer = await change(version);
    if (answer.ok || !answer.conflict) return answer;
    const fresh = await reload();
    if (!fresh) return { ok: false, error: 'This page is not there any more.', conflict: false };
    return fresh.page.body === text ? change(fresh.page.version) : answer;
  };

  const save = async () => {
    if (!draft) return;
    const saved = await run(() => onLatest((v) => savePageText(page.id, v, draft.text)), 'Saved.');
    if (saved) onDraft(undefined);
  };
  const addNote = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => addPageNote(page.id, note), 'Note added.')) setNote('');
  };
  const move = (e: FormEvent) => {
    e.preventDefault();
    return run(
      () => onLatest((v) => movePageTo(page.id, v, target || null)),
      target ? `Moved to ${pages.find((p) => p.id === target)?.name}.` : 'Moved out of its topic.',
    );
  };
  const remove = async () => {
    setBusy(true);
    const answer = await deletePage(page.id, version);
    setBusy(false);
    if (answer.ok) onDeleted();
    else {
      setError(
        answer.conflict
          ? 'This page just changed. Read it again before deleting it.'
          : answer.error,
      );
      if (answer.conflict) await reload();
    }
  };

  const { can } = details;
  const { topics, others } = moveTargets(page, pages);
  const changedMeanwhile = draft !== undefined && draft.original !== text && draft.text !== text;
  const cancelButton = (
    <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={busy}>
      Cancel
    </Button>
  );
  const opener = (name: Form | 'text', label: string) => (
    <Button type="button" size="sm" variant="outline" data-opens={name} onClick={() => start(name)}>
      {label}
    </Button>
  );
  // The heading above already names the page.
  const shown = text.replace(/^\s*#\s+(.+)\n?/, (line, title: string) =>
    title.trim() === page.name ? '' : line,
  );
  const reading = shown.trim() ? (
    markdown(shown)
  ) : (
    <p className="text-xs text-zinc-600 dark:text-zinc-300">This page has no text yet.</p>
  );

  return (
    <div ref={root} className="flex flex-col gap-3">
      {!draft ? (
        reading
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${labels}-text`} className="font-medium">
            Page text
          </label>
          <textarea
            id={`${labels}-text`}
            data-first
            rows={12}
            value={draft.text}
            onChange={(e) => onDraft({ ...draft, text: e.target.value })}
            className={field}
          />
          {changedMeanwhile && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-md border border-orange-700 p-3 dark:border-orange-400"
            >
              <p>
                {nameOf(details.page.updatedBy)} changed this page while you were editing. Nothing
                was written over, and your text is still above. The page now reads:
              </p>
              <div className="max-h-60 overflow-y-auto border-l-2 pl-3">{reading}</div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={save} disabled={busy}>
              {changedMeanwhile ? 'Save my text instead' : 'Save'}
            </Button>
            {cancelButton}
          </div>
        </div>
      )}

      {!open && (can.edit || can.note || can.delete) && (
        <div className="flex flex-wrap gap-2">
          {can.edit && opener('text', 'Edit text')}
          {can.note && opener('note', 'Add a note')}
          {can.edit && opener('move', 'Move')}
          {can.delete && opener('delete', 'Delete')}
        </div>
      )}
      {!can.edit && !can.note && (
        <p className="text-xs text-zinc-600 dark:text-zinc-300">
          You can read this page, not change it.
        </p>
      )}

      {open === 'note' && (
        <form onSubmit={addNote} className="flex flex-col gap-2">
          <label htmlFor={`${labels}-note`} className="font-medium">
            Note
          </label>
          <textarea
            id={`${labels}-note`}
            data-first
            required
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={field}
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Add note
            </Button>
            {cancelButton}
          </div>
        </form>
      )}
      {open === 'move' && (
        <form onSubmit={move} className="flex flex-col gap-2">
          <label htmlFor={`${labels}-topic`} className="font-medium">
            Topic
          </label>
          <select
            id={`${labels}-topic`}
            data-first
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className={`${field} min-h-10`}
          >
            <option value="">No topic</option>
            {topics.length > 0 && (
              <optgroup label="Topics">
                {topics.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Make a topic of">
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || target === current}>
              Move page
            </Button>
            {cancelButton}
          </div>
        </form>
      )}
      {open === 'delete' && (
        <fieldset aria-label="Delete this page" className="flex flex-col gap-2">
          <p>
            Delete “{page.name}” with its notes? Agents won’t find it any more, and you can’t get it
            back from here.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="border-red-700 text-red-700 hover:text-red-700 dark:border-red-400 dark:text-red-400 dark:hover:text-red-400"
              onClick={remove}
              disabled={busy}
            >
              Delete page
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-first
              onClick={cancel}
              disabled={busy}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <p role="status" className="text-xs text-zinc-600 empty:hidden dark:text-zinc-300">
        {done}
      </p>
    </div>
  );
}
