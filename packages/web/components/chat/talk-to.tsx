'use client';

import type { Specialist } from '@/lib/agent-controller/specialists';
import { cn } from '@/lib/utils';

/**
 * Who a new chat is with: the main chat, which hands work out, or one specialist directly
 * (a chat in that specialist's mode). Shown on a new chat's empty state; once the chat
 * starts it stays with whoever it began with.
 */
export function TalkTo({
  specialists,
  value,
  onChange,
}: {
  specialists: readonly Specialist[];
  /** The picked specialist's mode id; undefined is the main chat. */
  value: string | undefined;
  onChange: (modeId: string | undefined) => void;
}) {
  if (specialists.length === 0) return null;
  const options = [{ modeId: undefined, name: 'Chat' }, ...specialists];
  return (
    <fieldset className="flex flex-wrap items-center justify-center gap-1.5">
      <legend className="sr-only">Talk to</legend>
      <span aria-hidden className="mr-1 text-muted-foreground text-sm">
        Talk to
      </span>
      {options.map((o) => {
        const on = o.modeId === value;
        return (
          <button
            key={o.modeId ?? 'chat'}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.modeId)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm transition-colors',
              'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
              on
                ? 'border-foreground bg-foreground text-background'
                : 'bg-card text-foreground hover:bg-accent',
            )}
          >
            {o.name}
          </button>
        );
      })}
    </fieldset>
  );
}
