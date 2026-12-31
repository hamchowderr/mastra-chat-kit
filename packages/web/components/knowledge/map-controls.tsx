'use client';

import { PauseIcon, PlayIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { PageFilters } from '@/lib/agent-controller/knowledge-pages';
import type { MapFound } from '@/lib/agent-controller/use-knowledge-map';
import type { TypedSearch } from '@/lib/agent-controller/use-knowledge-search';
import { cn } from '@/lib/utils';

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

const navLink =
  'inline-flex min-h-11 items-center rounded-lg px-2 font-medium text-zinc-600 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring dark:text-zinc-300';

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

/** The page's name, and the way to the other pages. */
export function MapHeader() {
  return (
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
  );
}

/** An open topic or group, with the way out of it. */
export function Tag({ name, onClose }: { name: string; onClose: () => void }) {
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

export function PauseButton({ paused, onToggle }: { paused: boolean; onToggle: () => void }) {
  const Icon = paused ? PlayIcon : PauseIcon;
  return (
    <button
      type="button"
      aria-label="Pause motion"
      title="Pause motion"
      aria-pressed={paused}
      onClick={onToggle}
      className={cn(
        field,
        focus,
        'inline-flex size-11 shrink-0 items-center justify-center motion-reduce:hidden',
      )}
    >
      <Icon aria-hidden className="size-4" />
    </button>
  );
}

/** Which pages are drawn. The button counts the filters that are on. */
export function FilterButton({
  filters,
  onChange,
}: {
  filters: PageFilters;
  onChange: (filters: PageFilters) => void;
}) {
  const on = Number(filters.writtenBy !== 'all') + Number(filters.days !== undefined);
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
    <search className="min-w-0 flex-1 basis-40 sm:max-w-80">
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

/** What the search answered. The pages with the words light up on the map; the others don't. */
export function SearchResults({
  search,
  drawn,
  onSelect,
}: {
  search: TypedSearch<MapFound>;
  /** The pages on the map; undefined when it shows topics. */
  drawn: ReadonlySet<string> | undefined;
  onSelect: (id: string) => void;
}) {
  const { matches, related, more } =
    search.kind === 'done' ? search.hits : { matches: [], related: [], more: undefined };
  const hidden = drawn ? matches.filter((p) => !drawn.has(p.id)).length : 0;
  return (
    <div className="flex flex-col gap-2 empty:hidden has-[>p:only-child:empty]:hidden">
      <p role="status" className="text-sm empty:hidden">
        {search.kind === 'loading' && 'Searching…'}
        {search.kind === 'off' && 'Knowledge is turned off on this server.'}
        {search.kind === 'error' && 'The search didn’t go through. Try again.'}
        {search.kind === 'done' &&
          (matches.length === 0
            ? 'No page has that in its name, text or notes.'
            : `${matches.length === 1 ? '1 page' : `${matches.length.toLocaleString()} pages`} found.${
                more ? ' There may be more: add a word to find fewer.' : ''
              }${hidden ? ` ${hidden.toLocaleString()} of them ${hidden === 1 ? 'is' : 'are'} not on the map.` : ''}`)}
      </p>
      <FoundPages label="Pages found" pages={matches} onSelect={onSelect} />
      {related.length > 0 && (
        <section aria-label="Might be related" className="flex flex-col gap-1">
          <h2 className="text-sm text-zinc-600 dark:text-zinc-300">Might be related</h2>
          <FoundPages label="Pages that might be related" pages={related} onSelect={onSelect} />
        </section>
      )}
    </div>
  );
}

function FoundPages({
  label,
  pages,
  onSelect,
}: {
  label: string;
  pages: { id: string; name: string }[];
  onSelect: (id: string) => void;
}) {
  if (pages.length === 0) return null;
  return (
    <ol aria-label={label} className="flex max-h-[84px] flex-wrap gap-1.5 overflow-y-auto p-0.5">
      {pages.map(({ id, name }) => (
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
  );
}
