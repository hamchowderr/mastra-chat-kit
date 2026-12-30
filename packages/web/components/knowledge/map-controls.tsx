'use client';

import { SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { KnowledgeSearch } from '@/lib/agent-controller/use-knowledge-search';
import { cn } from '@/lib/utils';

export type Options<T> = readonly (readonly [value: T, label: string])[];

/** A row of buttons with one pressed, its label shown before it. */
export function Choice<T>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Options<T>;
}): ReactNode {
  return (
    <fieldset className="flex items-center gap-1 rounded-lg border p-1">
      <legend className="sr-only">{label}</legend>
      <span aria-hidden className="px-1.5 text-xs text-zinc-600 dark:text-zinc-300">
        {label}
      </span>
      {options.map(([option, text]) => (
        <button
          key={text}
          type="button"
          aria-pressed={option === value}
          onClick={() => onChange(option)}
          className={cn(
            'min-h-8 rounded-md px-2.5 font-medium text-sm focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
            option === value
              ? 'bg-accent text-accent-foreground'
              : 'text-zinc-600 hover:text-foreground dark:text-zinc-300',
          )}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

/**
 * Ask what agents would find: the same search their knowledge_search runs. The pages it
 * returns are listed best match first, and light up in the view below.
 */
export function AskBox({
  question,
  onAsk,
  search,
  found,
  hidden,
  onSelect,
}: {
  question: string;
  onAsk: (question: string) => void;
  search: KnowledgeSearch;
  /** The pages found, best match first. */
  found: { id: string; name: string }[];
  /** How many of them the current view or filters leave out. */
  hidden: number;
  onSelect: (id: string) => void;
}) {
  return (
    <search className="flex flex-col gap-2">
      <label className="flex max-w-xl items-center gap-2 rounded-lg border bg-card px-3 focus-within:outline-2 focus-within:outline-ring focus-within:outline-offset-2">
        <SearchIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          autoComplete="off"
          value={question}
          onChange={(e) => onAsk(e.target.value)}
          placeholder="Ask what agents would find"
          aria-label="Ask what agents would find"
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600 dark:placeholder:text-zinc-300"
        />
      </label>
      <p role="status" className="text-sm empty:hidden">
        {search.kind === 'loading' && 'Searching…'}
        {search.kind === 'off' && 'Knowledge is turned off on this server.'}
        {search.kind === 'error' && 'The search didn’t go through. Try again.'}
        {search.kind === 'done' &&
          (found.length === 0
            ? 'No page was found for this. An agent would have nothing to go on.'
            : `The search finds ${found.length === 1 ? '1 page' : `${found.length} pages, closest first. The last ones may have little to do with it`}.${
                hidden ? ` ${hidden} of them ${hidden === 1 ? 'is' : 'are'} not in this view.` : ''
              }`)}
      </p>
      {found.length > 0 && (
        <ol aria-label="Pages found" className="flex flex-wrap gap-1.5">
          {found.map(({ id, name }) => (
            <li key={id}>
              <button
                type="button"
                onClick={() => onSelect(id)}
                className="min-h-8 rounded-md border bg-card px-2.5 text-card-foreground text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
              >
                {name}
              </button>
            </li>
          ))}
        </ol>
      )}
    </search>
  );
}
