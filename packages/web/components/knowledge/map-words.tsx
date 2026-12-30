import type { View } from '@/components/knowledge/map-controls';
import { TalkShape } from '@/components/knowledge/page-marks';
import type { Circle } from '@/lib/agent-controller/knowledge-circle';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

// What the knowledge map says in words, above and below the drawing.

const strong = 'font-semibold text-foreground';

/** The sentence above the drawing: what the pages are, and how the agent uses them. */
export function Lead({
  circle,
  agent,
  open,
}: {
  circle: Circle;
  agent: { name: string };
  /** The page the agent has open now. */
  open: MapPage | undefined;
}) {
  const most = circle.marks.reduce<(typeof circle.marks)[number] | undefined>(
    (best, mark) => (mark.opens > (best?.opens ?? 0) ? mark : best),
    undefined,
  );
  const never = circle.topics.filter((t) => t.id !== undefined && !t.opens);
  return (
    <p
      aria-live="polite"
      className="max-w-[62ch] text-pretty text-zinc-600 sm:text-[17px] dark:text-zinc-300"
    >
      These are the pages your agents keep.{' '}
      {most ? (
        <>
          {agent.name} reads <b className={strong}>{most.page.name}</b> the most
          {never.length > 0 && (
            <>
              {' '}
              and has never needed{' '}
              <b className={strong}>
                {never.length > 2
                  ? `${never.length} topics`
                  : never.map((t) => t.name).join(' or ')}
              </b>
            </>
          )}
          .
        </>
      ) : (
        <>{agent.name} has not read any of these yet.</>
      )}
      {open && (
        <>
          {' '}
          {agent.name} has <b className={strong}>{open.name}</b> open now.
        </>
      )}
    </p>
  );
}

const dot = 'block shrink-0 rounded-full';

/** How to read the drawing. */
export function HowToRead({
  agent,
  view,
  talks,
}: {
  agent: { name: string };
  view: View;
  /** Conversations are on screen. */
  talks: boolean;
}) {
  return (
    <ul className="flex flex-wrap justify-center gap-x-7 gap-y-1.5 text-sm text-zinc-600 dark:text-zinc-300 [&>li]:flex [&>li]:items-center [&>li]:gap-2">
      {view === 'circle' && <li>Closer means {agent.name} read it more recently</li>}
      {view !== 'groups' && (
        <li>
          <span aria-hidden className={`${dot} size-2 bg-current`} />
          <span aria-hidden className={`${dot} size-4 bg-current`} />
          Bigger means read more often
        </li>
      )}
      <li>
        <span aria-hidden className={`${dot} size-3.5 border-[2.5px] border-current`} />
        Empty means never read
      </li>
      {talks && (
        <li>
          <svg aria-hidden="true" viewBox="-15 -15 30 30" className="size-4">
            <TalkShape r={13} opened />
          </svg>
          One of your conversations
        </li>
      )}
    </ul>
  );
}
