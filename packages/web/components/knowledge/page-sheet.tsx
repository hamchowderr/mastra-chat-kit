import { XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { tintClass } from '@/components/knowledge/tint';
import type { Color } from '@/components/monitor/agent-face';
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

const closeButton =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring';

function Head({ topic, title, close }: { topic: string; title: ReactNode; close: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-2 bg-[color-mix(in_oklab,var(--tint)_15%,var(--card))] pt-4 pr-3.5 pb-5 pl-6">
      <p className="font-medium text-zinc-600 dark:text-zinc-300">{topic}</p>
      {close}
      {title}
    </div>
  );
}
const heading =
  'col-span-2 text-balance font-semibold text-[27px] text-foreground leading-[1.12] tracking-tight [overflow-wrap:anywhere]';

/**
 * The card a page opens in, in the color of the agent that reads it most: beside the
 * map when there is room, and up from the bottom of a smaller screen.
 */
export function PageSheet({
  name,
  topic,
  what = 'Page',
  color,
  wide,
  onClose,
  children,
}: {
  /** Missing: no page is open. */
  name: string | undefined;
  /** The small line above the name. */
  topic: string;
  /** What the card is of, for its accessible name. */
  what?: 'Page' | 'List';
  color: Color | undefined;
  wide: boolean;
  /** `focus`: whether the focus still has to go back to the page's mark. */
  onClose: (focus: boolean) => void;
  children: ReactNode;
}) {
  if (wide) {
    return name === undefined ? null : (
      <aside
        aria-label={`${what}: ${name}`}
        className={cn(
          tintClass(color),
          'my-4 mr-4 min-h-0 overflow-y-auto rounded-3xl bg-card text-card-foreground shadow-xl ring-1 ring-foreground/10',
        )}
      >
        <Head
          topic={topic}
          title={<h2 className={heading}>{name}</h2>}
          close={
            <button
              type="button"
              aria-label={`Close ${what.toLowerCase()}`}
              onClick={() => onClose(true)}
              className={closeButton}
            >
              <XIcon aria-hidden className="size-5" />
            </button>
          }
        />
        <div className="px-6 pt-5 pb-6">{children}</div>
      </aside>
    );
  }
  return (
    <Sheet open={name !== undefined} onOpenChange={(open) => !open && onClose(false)}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className={cn(
          tintClass(color),
          'mx-auto max-h-[88dvh] max-w-2xl gap-0 overflow-hidden rounded-t-3xl border-0 bg-card text-base text-card-foreground',
        )}
      >
        <Head
          topic={topic}
          title={<SheetTitle className={heading}>{name}</SheetTitle>}
          close={
            <SheetClose aria-label={`Close ${what.toLowerCase()}`} className={closeButton}>
              <XIcon aria-hidden className="size-5" />
            </SheetClose>
          }
        />
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-8">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
