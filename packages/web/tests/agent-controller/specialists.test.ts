import { describe, expect, it } from 'vitest';
import { specialistsOf, talkingTo } from '@/lib/agent-controller/specialists';

describe('specialists', () => {
  const list = specialistsOf([
    { id: 'chat', name: 'Chat' },
    { id: 'plan', name: 'Plan' },
    { id: 'as-writer', name: 'Writer' },
    { id: 'as-code' },
  ]);

  it("reads the specialists from the controller's modes, by their mode ids", () => {
    expect(list).toEqual([
      { id: 'writer', modeId: 'as-writer', name: 'Writer' },
      { id: 'code', modeId: 'as-code', name: 'code' },
    ]);
  });

  it('follows the pick on a new chat, then the mode the thread runs in', () => {
    expect(talkingTo(list, false, 'as-code', 'as-writer')?.name).toBe('Writer');
    expect(talkingTo(list, false, 'as-code', undefined)).toBeUndefined();
    expect(talkingTo(list, true, 'as-code', 'as-writer')?.id).toBe('code');
    expect(talkingTo(list, true, 'chat', undefined)).toBeUndefined();
  });
});
