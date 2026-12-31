import { describe, expect, it } from 'vitest';
import { type AgentControllerTranscript, emptyTranscript } from '@/lib/agent-controller/events';
import { firstSpeaker, namedMembers, speakerOf } from '@/lib/agent-controller/group';
import { reduceAgentControllerEvent } from '@/lib/agent-controller/reduce';

const members = [
  { id: 'writer', name: 'Writer', modeId: 'as-writer' },
  { id: 'review', name: 'Reviewer', modeId: 'as-review' },
];

describe('group threads', () => {
  it('finds the members a message names, in the order named', () => {
    expect(
      namedMembers('@reviewer check it, then @Writer fix it', members).map((m) => m.id),
    ).toEqual(['review', 'writer']);
    // An email address or a longer word is not a mention.
    expect(namedMembers('mail me@writer.com or @writers', members)).toEqual([]);
  });

  it('sends a message to the first member named, else the lead', () => {
    expect(firstSpeaker(members, 'what do you think, @review?')?.id).toBe('review');
    expect(firstSpeaker(members, 'what do you think?')?.id).toBe('writer');
    expect(firstSpeaker([], 'hi')).toBeUndefined();
  });

  it('labels a reply with the member whose mode is speaking', () => {
    let t: AgentControllerTranscript = { ...emptyTranscript(), members, activeMode: 'as-review' };
    t = reduceAgentControllerEvent(t, {
      type: 'message_start',
      message: { id: 'm1', role: 'assistant', content: [] },
    });
    expect(speakerOf(t, 'm1')?.name).toBe('Reviewer');
    // A later mode change does not relabel it.
    t = reduceAgentControllerEvent(t, { type: 'mode_changed', modeId: 'as-writer' });
    t = reduceAgentControllerEvent(t, {
      type: 'message_end',
      message: { id: 'm1', role: 'assistant', content: [] },
    });
    expect(speakerOf(t, 'm1')?.name).toBe('Reviewer');
  });
});
