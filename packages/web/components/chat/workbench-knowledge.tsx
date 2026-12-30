'use client';

import { BookOpenIcon, SearchIcon, UserIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type KnowledgeHit, searchKnowledge } from '@/lib/agent-controller/kit-routes';
import { cn } from '@/lib/utils';

/** How long typing must pause before the search runs. */
const DEBOUNCE_MS = 250;

type SearchState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; hits: KnowledgeHit[] }
  | { kind: 'off' }
  | { kind: 'error' };

/**
 * Knowledge tab — search the pages the agent answers from (Mastra Knowledge): the shared
 * docs and anything the user asked it to keep for them. The server reads as the signed-in
 * user and blends keyword and semantic matches (`Knowledge.searchPages`), the same pages
 * the agent's knowledge_search finds. Read-only: the agent writes pages.
 */
export function WorkbenchKnowledge() {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ kind: 'idle' });

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setState({ kind: 'idle' });
      return;
    }
    const aborter = new AbortController();
    const timer = setTimeout(() => {
      setState({ kind: 'loading' });
      searchKnowledge(q, aborter.signal).then(
        (hits) => setState(hits === null ? { kind: 'off' } : { kind: 'done', hits }),
        (error: unknown) => {
          if (!aborter.signal.aborted) setState({ kind: 'error' });
          return error;
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      aborter.abort();
    };
  }, [query]);

  return (
    <div className="flex h-full flex-col gap-3">
      <label className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 focus-within:ring-2 focus-within:ring-ring/50">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Knowledge"
          aria-label="Search Knowledge"
          className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-auto">
        <Results state={state} />
      </div>
    </div>
  );
}

function Results({ state }: { state: SearchState }) {
  if (state.kind === 'idle') {
    return (
      <Hint>
        Find what the agent knows: the shared docs, and anything you asked it to remember. Type a
        word or a question.
      </Hint>
    );
  }
  if (state.kind === 'loading') return <Hint>Searching…</Hint>;
  if (state.kind === 'off') return <Hint>Knowledge is turned off on this server.</Hint>;
  if (state.kind === 'error') return <Hint>The search didn’t go through. Try again.</Hint>;
  if (state.hits.length === 0) return <Hint>Nothing in Knowledge matches that.</Hint>;
  return (
    <ul className="flex flex-col gap-2">
      {state.hits.map((hit) => (
        <HitCard key={`${hit.pageId}-${hit.note ? hit.excerpt : ''}`} hit={hit} />
      ))}
    </ul>
  );
}

function HitCard({ hit }: { hit: KnowledgeHit }) {
  return (
    <li className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
      <div className="flex items-start gap-2">
        <BookOpenIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 font-medium text-sm">{hit.name}</span>
        {hit.own && (
          <span
            className="flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-[11px] text-primary"
            title="Something you asked the agent to keep"
          >
            <UserIcon className="size-3" />
            Yours
          </span>
        )}
      </div>
      {hit.description && <p className="text-muted-foreground text-xs">{hit.description}</p>}
      {hit.excerpt && (
        <p className={cn('text-pretty text-sm', hit.note && 'border-border border-l-2 pl-2')}>
          {hit.excerpt}
        </p>
      )}
    </li>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 py-8 text-center text-pretty text-muted-foreground text-sm">{children}</p>
  );
}
