import { type MapAgent, pagesText } from '@/components/knowledge/agent-list';
import { listed, readersOf, readsOf } from '@/lib/agent-controller/knowledge-readers';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

const strong = 'font-semibold text-foreground';

/** The page the most agents read, when any two read the same one. */
function widest(pages: MapPage[]): MapPage | undefined {
  const [first] = [...pages].sort(
    (a, b) => readersOf(b).length - readersOf(a).length || readsOf(b) - readsOf(a),
  );
  return first && readersOf(first).length > 1 ? first : undefined;
}

/** The sentence above the map: what it shows now. */
export function MapLead({
  pages,
  agents,
  around,
  picked,
  selected,
  nameOf,
}: {
  /** The pages on the map. */
  pages: MapPage[];
  /** Every agent, and how many of them stand around the map. */
  agents: MapAgent[];
  around: number;
  picked: MapAgent | undefined;
  selected: MapPage | undefined;
  nameOf: (agentId: string) => string;
}) {
  const wide = widest(pages);
  const readers = selected ? readersOf(selected) : [];
  return (
    <p
      aria-live="polite"
      className="max-w-[66ch] text-pretty text-zinc-600 sm:text-[17px] sm:leading-snug dark:text-zinc-300"
    >
      {selected ? (
        <>
          <b className={strong}>{selected.name}</b>{' '}
          {readers.length
            ? `is read by ${listed(readers.map(nameOf))}.`
            : 'has not been read by any agent.'}
        </>
      ) : picked ? (
        <>
          <b className={strong}>{picked.name}</b>{' '}
          {picked.pages ? (
            <>
              has read <b className={strong}>{pagesText(picked.pages)}</b>
            </>
          ) : (
            'has not read any page yet'
          )}
          {picked.open && (
            <>
              {' '}
              and has <b className={strong}>{picked.open}</b> open now
            </>
          )}
          .
        </>
      ) : (
        <>
          Each page sits nearest the agents that read it most.
          {wide && (
            <>
              {' '}
              <b className={strong}>{wide.name}</b> is shared the widest, by{' '}
              {readersOf(wide).length} of your {agents.length} agents.
            </>
          )}
          {around < agents.length && ` The ${around} that read the most stand around the map.`}
        </>
      )}
    </p>
  );
}
