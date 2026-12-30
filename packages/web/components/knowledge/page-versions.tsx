import { UserIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { mainButton, quietButton, small } from '@/components/knowledge/page-style';
import { WriterFace } from '@/components/knowledge/writer-face';
import { writerOf } from '@/lib/agent-controller/knowledge-pages';
import { changedParts } from '@/lib/agent-controller/text-diff';
import { cn } from '@/lib/utils';

/** Letters from which a version gets its own scrolling box. */
const LONG = 350;

/** How a version is called when it isn't the person's own: "Writer’s", or "the other". */
export function versionNames(author: string, nameOf: (author: string) => string) {
  const agent = writerOf(author).kind === 'agent' ? nameOf(author) : undefined;
  return {
    who: agent ?? 'Someone else',
    title: agent ? `${agent}’s version` : 'The other version',
    use: agent ? `Use ${agent}’s` : 'Use the other one',
  };
}

function Version({
  title,
  face,
  text,
  other,
  mine = false,
  action,
}: {
  title: string;
  face: ReactNode;
  text: string;
  /** The version it is compared with. */
  other: string;
  mine?: boolean;
  action: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex flex-col gap-3 rounded-[18px] px-[18px] py-4',
        mine
          ? 'bg-[color-mix(in_oklab,var(--topic)_13%,var(--card))]'
          : 'bg-zinc-100 dark:bg-zinc-800',
      )}
    >
      <h3 className="flex items-center gap-2.5 font-semibold">
        {face}
        {title}
      </h3>
      <p
        // A long text scrolls in its own box, so both versions and their buttons stay near.
        tabIndex={text.length > LONG ? 0 : undefined}
        className={cn(
          'whitespace-pre-wrap text-base leading-[1.6] [overflow-wrap:anywhere]',
          text.length > LONG &&
            'max-h-[34dvh] overflow-y-auto rounded-lg focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-4',
        )}
      >
        {changedParts(text, other).map((part, i) =>
          part.changed ? (
            <mark
              // biome-ignore lint/suspicious/noArrayIndexKey: the parts have no other identity
              key={i}
              className="rounded-[4px] bg-[color-mix(in_oklab,var(--topic)_30%,transparent)] px-0.5 text-inherit"
            >
              {part.text}
            </mark>
          ) : (
            part.text
          ),
        )}
      </p>
      {action}
    </section>
  );
}

/**
 * The page changed while a person was editing it: both texts, one above the other, with the
 * words that differ marked. Nothing is saved until the person picks one.
 */
export function PageVersions({
  mine,
  theirs,
  author,
  nameOf,
  busy,
  onMine,
  onTheirs,
  onBack,
}: {
  mine: string;
  theirs: string;
  /** Who saved the other version. */
  author: string;
  nameOf: (author: string) => string;
  busy: boolean;
  onMine: () => void;
  onTheirs: () => void;
  onBack: () => void;
}) {
  const other = versionNames(author, nameOf);
  return (
    <div className="flex flex-col gap-4">
      <p data-first tabIndex={-1} className={cn(small, 'outline-none')}>
        {other.who} saved a change to this page while you were editing. Which version should your
        agents use? The words that differ are marked.
      </p>
      <Version
        mine
        title="Your version"
        face={
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-card">
            <UserIcon aria-hidden className="size-4" />
          </span>
        }
        text={mine}
        other={theirs}
        action={
          <button
            type="button"
            className={cn(mainButton, 'self-start')}
            onClick={onMine}
            disabled={busy}
          >
            Use mine
          </button>
        }
      />
      <Version
        title={other.title}
        face={<WriterFace author={author} />}
        text={theirs}
        other={mine}
        action={
          <button
            type="button"
            className={cn(mainButton, 'self-start')}
            onClick={onTheirs}
            disabled={busy}
          >
            {other.use}
          </button>
        }
      />
      <button
        type="button"
        className={cn(quietButton, 'self-start')}
        onClick={onBack}
        disabled={busy}
      >
        Keep editing mine
      </button>
    </div>
  );
}
