import type { ReactNode } from 'react';
import { LOOKS, type Look } from '@/lib/agent-controller/knowledge-compare';
import { cn } from '@/lib/utils';

const focus = 'focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2';

const TEXT: Record<Look, string> = {
  behind: 'changed since read',
  shared: 'shared by 3 or more',
  one: 'only one agent reads',
  nobody: 'nobody reads',
};

/** Leaves only some pages on the map (bead mastra-chat-kit-m7r.15), and says how many they are. */
export function LookButtons({
  counts,
  look,
  onPick,
}: {
  counts: Record<Look, number>;
  look: Look | undefined;
  onPick: (look: Look) => void;
}) {
  const shown = LOOKS.filter((one) => counts[one] > 0 || one === look);
  return shown.length === 0 ? null : (
    // biome-ignore lint/a11y/useSemanticElements: buttons that change the map, not a form's fields
    <div role="group" aria-label="Show only" className="-ml-3 flex flex-wrap">
      {shown.map((one) => (
        <button
          key={one}
          type="button"
          aria-pressed={one === look}
          onClick={() => onPick(one)}
          className={cn(
            'min-h-11 rounded-xl px-3 text-zinc-600 dark:text-zinc-300',
            one === look
              ? 'bg-foreground text-background dark:text-background'
              : 'hover:bg-zinc-100 dark:hover:bg-zinc-800',
            focus,
          )}
        >
          <b
            className={cn(
              'font-semibold tabular-nums',
              one === look ? 'text-background' : 'text-foreground',
            )}
          >
            {counts[one].toLocaleString()}
          </b>{' '}
          {TEXT[one]}
        </button>
      ))}
    </div>
  );
}

/** The same pages as a map or as a table. */
export function ViewSwitch({
  table,
  onChange,
}: {
  table: boolean;
  onChange: (table: boolean) => void;
}): ReactNode {
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons that change the view, not a form's fields
    <div
      role="group"
      aria-label="View"
      className="inline-flex shrink-0 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800"
    >
      {[false, true].map((one) => (
        <button
          key={`${one}`}
          type="button"
          aria-pressed={one === table}
          onClick={() => onChange(one)}
          className={cn(
            'min-h-9 rounded-lg px-4 font-medium',
            one === table ? 'bg-background shadow-sm' : 'text-zinc-600 dark:text-zinc-300',
            focus,
          )}
        >
          {one ? 'Table' : 'Map'}
        </button>
      ))}
    </div>
  );
}
