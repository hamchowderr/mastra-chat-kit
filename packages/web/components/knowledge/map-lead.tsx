import { type MapAgent, pagesText, type Unit } from '@/components/knowledge/map-units';
import type { Look } from '@/lib/agent-controller/knowledge-compare';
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

/** What a filter leaves, after "3 pages". `who` picked them out; without one, any agent. */
function lookText(look: Look, one: boolean, who: string | undefined): string {
  if (look === 'behind')
    return `changed after ${who ?? 'an agent'} last read ${one ? 'it' : 'them'}`;
  if (look === 'nobody') return 'that no agent has read';
  if (look === 'one') return `that only ${who ?? 'one agent'} has read`;
  return 'that three or more agents have read';
}

/** The sentence above the map: what it shows now. */
export function MapLead({
  view,
  asked,
  marks,
  units,
  agents,
  topics,
  groups,
  group,
  picked,
  other,
  selected,
  whole,
  table,
  nameOf,
}: {
  view: PageView;
  /** What was asked for: on a map with every page, some of `view`. */
  asked: PageView;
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
  /** The one it is compared with. */
  other: MapAgent | undefined;
  selected: MapPage | undefined;
  /** Every page has its own mark. */
  whole: boolean;
  table: boolean;
  nameOf: (agentId: string) => string;
}) {
  const { total, scope } = asked;
  const more = marks.find((m) => m.kind === 'more');
  const b = (text: string) => <b className={strong}>{text}</b>;
  const inside =
    table || marks.some((m) => m.kind === 'topic')
      ? ' Open a topic to see its pages.'
      : more
        ? ` The map shows the ${(marks.length - 1).toLocaleString()} most read.`
        : '';
  const readers = selected ? readersOf(selected) : [];
  const topic =
    scope.topicId === undefined ? undefined : topicName(topics.find((t) => t.id === scope.topicId));
  const next = units.find((u) => u.kind === 'next');
  const wide = whole ? widest(marks) : undefined;
  const count = b(pagesText(total));
  const ofTopic = topic && <> of {b(topic)}</>;

  const say = () => {
    if (selected) {
      return (
        <>
          {b(selected.name)}{' '}
          {readers.length
            ? `is read by ${listed(readers.map(nameOf))}.`
            : 'has not been read by any agent.'}
        </>
      );
    }
    if (picked && scope.latest) {
      return (
        <>
          The closer a page is, the more recently {b(picked.name)} read it.
          {total > marks.length &&
            ` These are the last ${marks.length} of ${total.toLocaleString()} pages.`}
        </>
      );
    }
    if (picked && other) {
      return (
        <>
          {b(picked.name)} and {b(other.name)} have both read {count}
          {ofTopic}.{inside}
        </>
      );
    }
    if (scope.look) {
      return (
        <>
          {count}
          {ofTopic}
          {group && !picked && <> read by {b(group.name)}</>}{' '}
          {lookText(scope.look, total === 1, picked?.name)}.{inside}
        </>
      );
    }
    if (picked) {
      return (
        <>
          {b(picked.name)}{' '}
          {picked.pages ? (
            <>
              has read {count}
              {ofTopic}
            </>
          ) : (
            'has not read any page yet'
          )}
          {picked.open && <> and has {b(picked.open)} open now</>}.
          {groups &&
            total > 0 &&
            ` ${table ? 'Beside it' : 'Around the map'} are the agents it shares the most with.`}
          {inside}
        </>
      );
    }
    if (group) {
      return (
        <>
          {b(group.name)}{' '}
          {group.members.some((id) => agents.find((a) => a.id === id)?.pages) ? (
            <>
              have read {count}
              {ofTopic}.
            </>
          ) : (
            'have not read any page yet.'
          )}
          {next &&
            ` These are agents ${group.first + 1} to ${group.first + units.length - 1} of ${group.members.length}.`}
          {inside}
        </>
      );
    }
    if (topic) {
      return (
        <>
          {b(topic)} has {count}.{inside}
        </>
      );
    }
    if (table) {
      return `How many pages of each topic every ${groups ? 'group of agents' : 'agent'} has read.${inside}`;
    }
    if (whole) {
      return (
        <>
          Each page sits nearest the agents that read it most.
          {wide && (
            <>
              {' '}
              {b(wide.name)} is shared the widest, by {readersOf(wide).length} of your{' '}
              {agents.length} agents.
            </>
          )}
        </>
      );
    }
    return (
      <>
        {count} in {view.topics.length.toLocaleString()} topics.{' '}
        {groups ? (
          <>{b(`${agents.length.toLocaleString()} agents`)}, grouped by the topic they read most.</>
        ) : (
          'Each topic sits nearest the agents that read it most.'
        )}
      </>
    );
  };
  return (
    <p
      aria-live="polite"
      className="max-w-[66ch] text-pretty text-zinc-600 sm:text-[17px] sm:leading-snug dark:text-zinc-300"
    >
      {say()}
    </p>
  );
}
