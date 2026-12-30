'use client';

import { SearchIcon, SlidersHorizontalIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { PageFilters } from '@/lib/agent-controller/knowledge-pages';
import type { KnowledgeSearch } from '@/lib/agent-controller/use-knowledge-search';
import { cn } from '@/lib/utils';

export type View = 'circle' | 'groups' | 'links';
const VIEWS = [
  ['circle', 'Circle'],
  ['groups', 'Groups'],
  ['links', 'Links'],
] as const satisfies [View, string][];
const WRITTEN_BY = [
  ['all', 'Anyone'],
  ['agents', 'Agents'],
  ['people', 'People'],
] as const satisfies [PageFilters['writtenBy'], string][];
const TIMES = [
  [undefined, 'Any time'],
  [7, 'The last 7 days'],
  [30, 'The last 30 days'],
] as const satisfies [number | undefined, string][];

const focus =
  'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-offset-2';
const field = 'min-h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800';

export function ViewSwitch({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <fieldset className={cn(field, 'flex p-[3px]')}>
      <legend className="sr-only">View</legend>
      {VIEWS.map(([option, text]) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === view}
          onClick={() => onChange(option)}
          className={cn(
            'min-h-9 rounded-[9px] px-4 font-medium',
            focus,
            option === view
              ? 'bg-background text-foreground shadow-sm'
              : 'text-zinc-600 hover:text-foreground dark:text-zinc-300',
          )}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

function Radios<T extends string | number | undefined>({
  name,
  label,
  value,
  onChange,
  options,
}: {
  name: string;
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, string])[];
}): ReactNode {
  return (
    <fieldset>
      <legend className="pb-1 font-semibold">{label}</legend>
      {options.map(([option, text]) => (
        <label key={text} className="flex min-h-9 items-center gap-2.5">
          <input
            type="radio"
            name={name}
            checked={option === value}
            onChange={() => onChange(option)}
            className="size-4 accent-foreground"
          />
          {text}
        </label>
      ))}
    </fieldset>
  );
}

/** Which pages are drawn. The button counts the filters that are on. */
export function FilterButton({
  filters,
  onChange,
  talksShown,
  onTalks,
}: {
  filters: PageFilters;
  onChange: (filters: PageFilters) => void;
  /** Missing when the view has no conversations to show. */
  talksShown: boolean | undefined;
  onTalks: (shown: boolean) => void;
}) {
  const on =
    Number(filters.writtenBy !== 'all') +
    Number(filters.days !== undefined) +
    Number(talksShown === false);
  return (
    <Popover>
      <PopoverTrigger
        className={cn(field, focus, 'inline-flex items-center gap-2 px-4 font-medium')}
      >
        <SlidersHorizontalIcon aria-hidden className="size-4" />
        Filter{on ? ` (${on})` : ''}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Filter" className="text-base">
        <Radios
          name="written-by"
          label="Written by"
          value={filters.writtenBy}
          onChange={(writtenBy) => onChange({ ...filters, writtenBy })}
          options={WRITTEN_BY}
        />
        <Radios
          name="read-in"
          label="Read or changed in"
          value={filters.days}
          onChange={(days) => onChange({ writtenBy: filters.writtenBy, ...(days ? { days } : {}) })}
          options={TIMES}
        />
        {talksShown !== undefined && (
          <label className="flex min-h-9 items-center gap-2.5 border-t pt-3">
            <input
              type="checkbox"
              checked={talksShown}
              onChange={(e) => onTalks(e.target.checked)}
              className="size-4 accent-foreground"
            />
            Show your conversations
          </label>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Finds pages by name, and by meaning with the search the agents' knowledge_search runs. */
export function SearchBox({
  question,
  onAsk,
}: {
  question: string;
  onAsk: (question: string) => void;
}) {
  return (
    <search className="order-last w-full sm:order-none sm:w-80">
      <label className={cn(field, focus, 'flex items-center gap-2.5 px-3.5')}>
        <SearchIcon aria-hidden className="size-4 shrink-0 text-zinc-600 dark:text-zinc-300" />
        <input
          type="search"
          autoComplete="off"
          value={question}
          onChange={(e) => onAsk(e.target.value)}
          placeholder="Find a page"
          aria-label="Find a page"
          className="h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-zinc-600 dark:placeholder:text-zinc-300"
        />
      </label>
    </search>
  );
}

/** What the search answered: the pages, best match first. They light up in the view below. */
export function SearchResults({
  search,
  found,
  hidden,
  onSelect,
}: {
  search: KnowledgeSearch;
  /** The pages found, best match first. */
  found: { id: string; name: string }[];
  /** How many of them the current view or filters leave out. */
  hidden: number;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2 empty:hidden has-[>p:only-child:empty]:hidden">
      <p role="status" className="text-sm empty:hidden">
        {search.kind === 'loading' && 'Searching…'}
        {search.kind === 'off' && 'Knowledge is turned off on this server.'}
        {search.kind === 'error' && 'The search didn’t go through. Try again.'}
        {search.kind === 'done' &&
          (found.length === 0
            ? 'No page was found. Your agents would find nothing about this either.'
            : `${found.length === 1 ? '1 page found' : `${found.length} pages found, the best match first. The last ones may have little to do with it`}.${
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
                className="min-h-9 rounded-full border bg-card px-3.5 text-card-foreground text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
              >
                {name}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
