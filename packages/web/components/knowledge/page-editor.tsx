'use client';

import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { field, mainButton, quietButton, reading, small } from '@/components/knowledge/page-style';
import { PageVersions, versionNames } from '@/components/knowledge/page-versions';
import {
  addPageNote,
  type Draft,
  deletePage,
  type EditAnswer,
  movePageTo,
  moveTargets,
  savePageText,
} from '@/lib/agent-controller/page-edits';
import { editableText, savedText } from '@/lib/agent-controller/page-text';
import type { MapPage, MapTopic } from '@/lib/agent-controller/use-knowledge-map';
import type { PageDetails } from '@/lib/agent-controller/use-page-details';
import { cn } from '@/lib/utils';

type Form = 'note' | 'move' | 'delete';

/** The page's text as a field, at the size it is read in and as tall as what is in it. */
function TextField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  /** The id of the line that says what saving does. */
  hint: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed text is what changes the height
  useLayoutEffect(() => {
    if (!area.current) return;
    area.current.style.height = 'auto';
    area.current.style.height = `${area.current.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={area}
      data-first
      rows={2}
      aria-label={label}
      aria-describedby={hint}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      // Wider than the text around it, so the words stay where they were read.
      className={cn(field, '-mx-3.5 -my-2.5 block w-[calc(100%+28px)] resize-none')}
    />
  );
}

/**
 * What a person can do with a page from the map (bead mastra-chat-kit-m7r.10): edit its text
 * where it is read, add a note, put it under another topic, delete it. Shows the page's text
 * when it is not being edited. `draft` is kept by the map, so opening another page doesn't lose it.
 */
export function PageEditor({
  page,
  details,
  topics: allTopics,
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
  /** Every topic, to move the page to. */
  topics: MapTopic[];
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
  /** Both versions are on screen, because the page changed while its text was edited. */
  const [comparing, setComparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [note, setNote] = useState('');
  const labels = useId();
  const root = useRef<HTMLDivElement>(null);
  const { version, body: text, topicId } = details.page;
  const current = topicId && topicId !== page.id ? topicId : '';
  const [target, setTarget] = useState(current);

  const shown = editableText(text, page, pages);
  /** The page's new text, with its links back in. */
  const mine = draft && savedText(draft.original, draft.text, page, pages);
  const changedMeanwhile = draft !== undefined && draft.original !== text && mine !== text;

  const open = draft ? (comparing && changedMeanwhile ? 'versions' : 'text') : form;
  const before = useRef(open);
  // A form takes the focus when it opens, and gives it back to its button when it closes.
  useEffect(() => {
    if (before.current === open) return;
    const opener = before.current === 'versions' ? 'text' : before.current;
    const selector = open ? '[data-first]' : `[data-opens="${opener}"]`;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
    before.current = open;
  }, [open]);

  const start = (next: Form | 'text') => {
    setError(undefined);
    setDone(undefined);
    if (next === 'text') onDraft({ text: shown.text, original: text });
    else setForm(next);
    if (next === 'move') setTarget(current);
  };
  const cancel = () => {
    setError(undefined);
    setForm(undefined);
    setComparing(false);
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
    } else if (answer.conflict) setComparing(true);
    else setError(answer.error);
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
    if (mine === undefined) return;
    const saved = await run(
      () => onLatest((v) => savePageText(page.id, v, mine)),
      page.test ? 'Saved.' : 'Saved. Your agents now use this text.',
    );
    if (!saved) return;
    setComparing(false);
    onDraft(undefined);
  };
  const addNote = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => addPageNote(page.id, note), 'Note added.')) setNote('');
  };
  const move = (e: FormEvent) => {
    e.preventDefault();
    return run(
      () => onLatest((v) => movePageTo(page.id, v, target || null)),
      target
        ? `Moved to ${[...topics, ...others].find((p) => p.id === target)?.name}.`
        : 'Moved out of its topic.',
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
  const { topics, others } = moveTargets(page, allTopics, pages);
  const other = versionNames(details.page.updatedBy, nameOf);
  const cancelButton = (
    <button type="button" className={quietButton} onClick={cancel} disabled={busy}>
      Cancel
    </button>
  );
  const opener = (name: Form | 'text', label: string) => (
    <button
      type="button"
      className={name === 'text' ? mainButton : quietButton}
      data-opens={name}
      onClick={() => start(name)}
    >
      {label}
    </button>
  );
  const fromHeading = text.slice(shown.heading.length);

  return (
    <div ref={root} className="flex flex-col gap-4">
      {open === 'versions' && draft ? (
        <PageVersions
          mine={draft.text}
          theirs={shown.text}
          author={details.page.updatedBy}
          nameOf={nameOf}
          busy={busy}
          onMine={save}
          onTheirs={() => {
            cancel();
            setDone(`Kept ${other.title.replace(/^The/, 'the')}. Your text was not saved.`);
          }}
          onBack={() => setComparing(false)}
        />
      ) : draft ? (
        <>
          <TextField
            label={`Text of ${page.name}`}
            hint={`${labels}-hint`}
            value={draft.text}
            onChange={(value) => onDraft({ ...draft, text: value })}
          />
          <p id={`${labels}-hint`} className={cn(small, 'pt-1')}>
            Change anything you like.{' '}
            {page.test
              ? 'This page is made up, so no agent reads it.'
              : 'Your agents use your text the next time they read this page.'}
            {shown.links.length > 0 && ' The names of linked pages stay links.'}
          </p>
          {changedMeanwhile && (
            <p role="alert" className="rounded-xl bg-zinc-100 px-3.5 py-2.5 dark:bg-zinc-800">
              {other.who} just saved a change to this page. Your text is safe: when you save, you
              see both versions and pick one.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={mainButton}
              onClick={changedMeanwhile ? () => setComparing(true) : save}
              disabled={busy}
            >
              Save changes
            </button>
            {cancelButton}
          </div>
        </>
      ) : fromHeading.trim() ? (
        <div className={cn(reading, '[&_a]:font-semibold [&_a]:text-(--topic-text)')}>
          {markdown(fromHeading)}
        </div>
      ) : (
        <p className={small}>This page has no text yet.</p>
      )}

      {!open && (can.edit || can.note || can.delete) && (
        <div className="flex flex-wrap items-center gap-0.5 sm:gap-1.5">
          {can.edit && opener('text', 'Edit')}
          {can.note && opener('note', 'Add a note')}
          {can.edit && opener('move', 'Move')}
          {can.delete && opener('delete', 'Delete')}
        </div>
      )}
      {!can.edit && !can.note && <p className={small}>You can read this page, not change it.</p>}

      {open === 'note' && (
        <form onSubmit={addNote} className="flex flex-col gap-2">
          <label htmlFor={`${labels}-note`} className="font-medium">
            Your note
          </label>
          <textarea
            id={`${labels}-note`}
            data-first
            required
            rows={3}
            placeholder="What should your agents know about this page?"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={cn(field, 'placeholder:text-zinc-600 dark:placeholder:text-zinc-300')}
          />
          <div className="flex gap-2">
            <button type="submit" className={mainButton} disabled={busy}>
              Add note
            </button>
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
            className={cn(field, 'min-h-12 text-base')}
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
            <button type="submit" className={mainButton} disabled={busy || target === current}>
              Move page
            </button>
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
            <button
              type="button"
              className={cn(
                mainButton,
                'bg-red-700 text-white hover:bg-red-800 dark:bg-red-700 dark:text-white dark:hover:bg-red-800',
              )}
              onClick={remove}
              disabled={busy}
            >
              Delete page
            </button>
            <button
              type="button"
              className={quietButton}
              data-first
              onClick={cancel}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <p
        role="status"
        className="rounded-xl bg-[#dff5ea] px-3.5 py-2.5 text-[#0a5a3e] text-[15px] empty:hidden dark:bg-[#12382a] dark:text-[#9cf0cd]"
      >
        {done}
      </p>
    </div>
  );
}
