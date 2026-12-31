import { type MapAgent, pagesText, type Unit } from '@/components/knowledge/map-units';
import { listed, readersOf, readsOf } from '@/lib/agent-controller/knowledge-readers';
import { type Mark, type PageView, topicName } from '@/lib/agent-controller/knowledge-view';
import type { MapPage, MapTopic } from '@/lib/agent-controller/use-knowledge-map';

const strong = 'font-semibold text-foreground';

/** The page the most agents read, when any two read the same one. */
function widest(marks: Mark[]): MapPage | undefined {
  const [first] = marks
    .flatMap((m) => (m.kind === 'page' ? [m.page] : []))
    .sort((a, b) => readersOf(b).length - readersOf(a).length || readsOf(b) - readsOf(a));
  return first && readersOf(first).length > 1 ? first : undefined;
}

/** The sentence above the map: what it shows now. */
export function MapLead({
  view,
  marks,
  units,
  agents,
  topics,
  groups,
  group,
  picked,
  selected,
  whole,
  nameOf,
}: {
  view: PageView;
  marks: Mark[];
  units: Unit[];
  agents: MapAgent[];
  /** Every topic. */
  topics: MapTopic[];
  /** Whether agents stand around the map in groups when none is open. */
  groups: boolean;
  /** The open group. */
  group: { name: string; members: string[]; first: number } | undefined;
  picked: MapAgent | undefined;
  selected: MapPage | undefined;
  /** Every page has its own mark. */
  whole: boolean;
  nameOf: (agentId: string) => string;
}) {
  const { total, scope } = view;
  const more = marks.find((m) => m.kind === 'more');
  const b = (text: string) => <b className={strong}>{text}</b>;
  const inside = marks.some((m) => m.kind === 'topic')
    ? ' Open a topic to see its pages.'
    : more
      ? ` The map shows the ${(marks.length - 1).toLocaleString()} most read.`
      : '';
  const readers = selected ? readersOf(selected) : [];
  const topic =
    scope.topicId === undefined ? undefined : topicName(topics.find((t) => t.id === scope.topicId));
  const next = units.find((u) => u.kind === 'next');
  const wide = whole ? widest(marks) : undefined;

  const text = selected ? (
    <>
      {b(selected.name)}{' '}
      {readers.length
        ? `is read by ${listed(readers.map(nameOf))}.`
        : 'has not been read by any agent.'}
    </>
  ) : picked ? (
    <>
      {b(picked.name)}{' '}
      {picked.pages ? (
        <>
          has read {b(pagesText(whole ? picked.pages : total))}
          {topic && <> of {b(topic)}</>}
        </>
      ) : (
        'has not read any page yet'
      )}
      {picked.open && <> and has {b(picked.open)} open now</>}.
      {groups && total > 0 && ' Around the map are the agents it shares the most with.'}
      {inside}
    </>
  ) : group ? (
    <>
      {b(group.name)}{' '}
      {group.members.some((id) => agents.find((a) => a.id === id)?.pages) ? (
        <>
          have read {b(pagesText(total))}
          {topic && <> of {b(topic)}</>}.
        </>
      ) : (
        'have not read any page yet.'
      )}
      {next &&
        ` ${group.first + 1} to ${group.first + units.length - 1} of ${group.members.length} agents are around the map.`}
      {inside}
    </>
  ) : topic ? (
    <>
      {b(topic)} has {b(pagesText(total))}.{inside}
    </>
  ) : whole ? (
    <>
      Each page sits nearest the agents that read it most.
      {wide && (
        <>
          {' '}
          {b(wide.name)} is shared the widest, by {readersOf(wide).length} of your {agents.length}{' '}
          agents.
        </>
      )}
    </>
  ) : (
    <>
      {b(pagesText(total))} in {view.topics.length.toLocaleString()} topics.{' '}
      {groups ? (
        <>{b(`${agents.length.toLocaleString()} agents`)}, grouped by the topic they read most.</>
      ) : (
        'Each topic sits nearest the agents that read it most.'
      )}
    </>
  );
  return (
    <p
      aria-live="polite"
      className="max-w-[66ch] text-pretty text-zinc-600 sm:text-[17px] sm:leading-snug dark:text-zinc-300"
    >
      {text}
    </p>
  );
}
