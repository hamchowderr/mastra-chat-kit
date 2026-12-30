// Group threads (server lib/group-threads.ts): the person and two to six specialists in one
// thread. The server decides who speaks after each reply; the browser picks who answers the
// person's own message (the first member it names with @, else the lead) by switching the
// thread's Session to that member's mode before sending, and labels each reply with who
// wrote it.

export type GroupMember = { id: string; name: string; modeId: string };

/** The members named with `@` in a message, in the order named, each once. */
export function namedMembers<M extends { id: string; name: string }>(
  text: string,
  members: readonly M[],
): M[] {
  const hits: Array<{ at: number; member: M }> = [];
  for (const member of members) {
    const names = [member.name, member.id].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const found = new RegExp(`(^|[^\\w@])@(${names.join('|')})(?![\\w-])`, 'i').exec(text);
    if (found) hits.push({ at: found.index, member });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.member);
}

/** Who answers a message in a group: the first member it names, else the lead. */
export function firstSpeaker(
  members: readonly GroupMember[],
  text: string,
): GroupMember | undefined {
  return namedMembers(text, members)[0] ?? members[0];
}

/** The name of the member who wrote a reply in a group thread, or undefined. */
export function speakerName(
  transcript: { members: readonly GroupMember[]; speakers: Readonly<Record<string, string>> },
  messageId: string,
): string | undefined {
  const id = transcript.speakers[messageId];
  return id ? transcript.members.find((m) => m.id === id)?.name : undefined;
}
