'use client';

import { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { startGroupThread } from '@/lib/agent-controller/kit-routes';
import type { Specialist } from '@/lib/agent-controller/specialists';
import { cn } from '@/lib/utils';

/** The fewest and most members a group thread has (server lib/group-threads.ts). */
const MIN_MEMBERS = 2;
const MAX_MEMBERS = 6;

/**
 * Set up a group thread: pick two to six specialists (the first picked leads) and write
 * the first message. The members you name with @Name answer in turn; otherwise the lead
 * answers and can hand the conversation on.
 */
export function NewGroupDialog({
  open,
  onOpenChange,
  specialists,
  onStarted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  specialists: readonly Specialist[];
  /** Called with the new group thread's id once the server has started it. */
  onStarted: (threadId: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked((p) =>
      p.includes(id) ? p.filter((x) => x !== id) : p.length < MAX_MEMBERS ? [...p, id] : p,
    );
  const ready = picked.length >= MIN_MEMBERS && text.trim().length > 0 && !busy;
  const lead = specialists.find((s) => s.id === picked[0]);

  const close = (next: boolean) => {
    if (!next) {
      setPicked([]);
      setText('');
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const threadId = await startGroupThread(picked, text.trim());
      close(false);
      onStarted(threadId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New group</DialogTitle>
          <DialogDescription>
            Pick {MIN_MEMBERS} to {MAX_MEMBERS} agents. The first one you pick leads. Name an agent
            with @ to hear from them; otherwise the lead answers and can pass to another.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="sr-only">Members</legend>
          {specialists.map((s) => {
            const on = picked.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(s.id)}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
                  on
                    ? 'border-foreground bg-foreground text-background'
                    : 'bg-card text-foreground hover:bg-accent',
                )}
              >
                {s.name}
                {on && s.id === picked[0] ? ' · lead' : ''}
              </button>
            );
          })}
        </fieldset>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">First message</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
            }}
            rows={3}
            placeholder={
              lead
                ? `For example: @${lead.name} what do you think?`
                : 'What should the group work on?'
            }
            className="resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring"
          />
        </label>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <button
            type="button"
            onClick={() => close(false)}
            className="h-9 rounded-lg border border-border px-4 font-medium text-sm transition-[scale] active:scale-[0.96]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => void submit()}
            className="h-9 rounded-lg bg-foreground px-4 font-medium text-background text-sm transition-[scale] active:scale-[0.96] disabled:opacity-50"
          >
            {busy ? 'Starting…' : 'Start group'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
