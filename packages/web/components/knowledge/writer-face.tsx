import { FolderIcon, UserIcon } from 'lucide-react';
import { AgentFace } from '@/components/monitor/agent-avatar';
import { writerOf } from '@/lib/agent-controller/knowledge-pages';
import { cn } from '@/lib/utils';

/** Who wrote something: the agent's own face, a person, or a folder. Its name stands beside it. */
export function WriterFace({ author, className }: { author: string; className?: string }) {
  const writer = writerOf(author);
  if (writer.kind === 'agent') {
    return <AgentFace agentId={writer.id} className={cn('size-8', className)} />;
  }
  const Icon = writer.kind === 'person' ? UserIcon : FolderIcon;
  return (
    <span
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-100',
        className,
      )}
    >
      <Icon aria-hidden className="size-4" />
    </span>
  );
}
