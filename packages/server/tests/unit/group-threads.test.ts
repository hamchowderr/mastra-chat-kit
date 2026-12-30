import { describe, expect, it } from 'vitest';
import { namedMembers } from '../../src/mastra/lib/group-threads';

describe('group threads', () => {
  const members = [
    { id: 'writer', name: 'Writer' },
    { id: 'review', name: 'Reviewer' },
  ];
  it('finds @named members in the order named, by name or id, each once', () => {
    expect(namedMembers('@Reviewer then @writer, and @review again', members)).toEqual([
      members[1],
      members[0],
    ]);
    expect(namedMembers('no names here, me@writer.com', members)).toEqual([]);
  });
});
