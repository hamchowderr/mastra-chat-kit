'use client';

import { PanelLeftIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

/** What the frame tells the side list. */
export type FrameList = {
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** It fills the sheet it is in. */
  fill: boolean;
  /** Close the list where it lies over the page; beside the page it stays. */
  close: () => void;
};

/**
 * The app's frame: the side list, and beside it whatever the page shows. The list can be
 * hidden, and a button in the corner brings it back. Below md it is a sheet that starts
 * closed. Inside, `group-data-[list=hidden]/frame:` styles apply while the list is hidden.
 */
export function ChatFrame({
  className,
  defaultCollapsed = false,
  list,
  children,
}: {
  className?: string | undefined;
  defaultCollapsed?: boolean;
  list: (frame: FrameList) => ReactNode;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  // Phones: the conversations list opens over the page as a sheet, closed by default.
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    // Recessed frame: the shell + both rails share the sidebar tone; the page floats inset
    // as a raised rounded panel (the "inset" layout — clean, subtle separation).
    <div
      data-list={collapsed ? 'hidden' : 'shown'}
      className={cn('group/frame relative flex h-dvh overflow-hidden bg-sidebar', className)}
    >
      {/* Below md the inline rail is hidden by CSS (no flash before the phone check runs)
          and the list opens as a sheet instead. */}
      <div className="contents max-md:hidden">
        {list({ collapsed, onToggleCollapse: () => setCollapsed((v) => !v), fill: false, close })}
      </div>
      {isMobile && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent
            side="left"
            showCloseButton={false}
            aria-describedby={undefined}
            className="gap-0 border-r-0 bg-sidebar p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            <SheetTitle className="sr-only">Conversations</SheetTitle>
            {/* The list fills the sheet, whose width the host's Sheet sets. */}
            {list({ collapsed: false, onToggleCollapse: close, fill: true, close })}
          </SheetContent>
        </Sheet>
      )}

      {/* Collapsed (or on a phone) → a floating control brings the conversations back
          (same spot as the in-sidebar toggle, so it appears to stay put). */}
      <button
        type="button"
        aria-label="Show conversations"
        onClick={() => (isMobile ? setOpen(true) : setCollapsed(false))}
        className={cn(
          'absolute top-2.5 left-2.5 z-20 flex size-8 items-center max-md:size-11 justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground active:scale-[0.96]',
          !collapsed && 'md:hidden',
        )}
      >
        <PanelLeftIcon className="size-4" />
      </button>

      {children}
    </div>
  );
}

/** The raised, floating panel: inset margin + rounded + border + soft shadow. */
export const framePanel =
  'm-1.5 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-background shadow-sm';
