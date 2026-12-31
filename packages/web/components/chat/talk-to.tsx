'use client';

import type { ReactNode } from 'react';
import { AgentFace } from '@/components/monitor/agent-face';
import type { Specialist } from '@/lib/agent-controller/specialists';
import { cn } from '@/lib/utils';

/** A button that picks an agent: its face from the agent monitor, then its name. */
export function AgentPill({
  agentId,
  picked,
  onClick,
  children,
}: {
  agentId: string;
  picked: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-full border py-1 pr-3 pl-1.5 text-sm transition-colors',
        'focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2',
        picked
          ? 'border-foreground bg-foreground text-background'
          : 'bg-card text-foreground hover:bg-accent',
      )}
    >
      <AgentFace agentId={agentId} inverse={picked} className="size-5" />
      <span>{children}</span>
    </button>
  );
}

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
  const options = [{ id: 'chat', modeId: undefined, name: 'Chat' }, ...specialists];
  return (
    <fieldset className="flex flex-wrap items-center justify-center gap-1.5">
      <legend className="sr-only">Talk to</legend>
      <span aria-hidden className="mr-1 text-muted-foreground text-sm">
        Talk to
      </span>
      {options.map((o) => (
        <AgentPill
          key={o.id}
          agentId={o.id}
          picked={o.modeId === value}
          onClick={() => onChange(o.modeId)}
        >
          {o.name}
        </AgentPill>
      ))}
    </fieldset>
  );
}
