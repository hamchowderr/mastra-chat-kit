import { describe, expect, it } from 'vitest';
import { firstUserText, isShownMessage, threadTitle } from '../../src/mastra/lib/thread-utils';
import { WORK_THREAD_KEY } from '../../src/mastra/lib/work-thread-info';

/** A stored signal as @mastra/core's signalToDBMessage writes it. */
function signal(type: string, text: string, attributes?: Record<string, string>) {
  return {
    id: `${type}-${text}`,
    role: 'signal',
    content: {
      format: 2,
      parts: [{ type: 'text', text }],
      metadata: { signal: { id: 's', type, ...(attributes ? { attributes } : {}) } },
    },
  };
}

const assistant = {
  id: 'a',
  role: 'assistant',
  content: { format: 2, parts: [{ type: 'text', text: 'Hi' }] },
};

describe('isShownMessage', () => {
  it('shows the person, the assistant and work-thread reports', () => {
    expect(isShownMessage(signal('user', 'hello'))).toBe(true);
    expect(isShownMessage(assistant)).toBe(true);
    expect(isShownMessage(signal('notification', 'done', { source: 'work-thread' }))).toBe(true);
  });

  it('hides context signals stored in the thread', () => {
    expect(isShownMessage(signal('state', 'Your session has access to: org:chat-kit'))).toBe(false);
    expect(isShownMessage(signal('system-reminder', 'UTC: 2026-12-30T10:00Z'))).toBe(false);
    expect(isShownMessage(signal('notification', 'schedule ran', { source: 'schedule' }))).toBe(
      false,
    );
  });
});

describe('firstUserText', () => {
  it('skips context signals and reports when titling a thread', () => {
    const msgs = [
      signal('state', 'Your session has access to: org:chat-kit'),
      signal('notification', 'finished', { source: 'work-thread' }),
      assistant,
      signal('user', 'Plan the launch'),
    ];
    expect(firstUserText(msgs)).toBe('Plan the launch');
  });
});

describe('threadTitle', () => {
  const members = [
    { id: 'writer', name: 'Writer' },
    { id: 'review', name: 'Reviewer' },
  ];
  const group = (title: string) =>
    threadTitle({
      title,
      metadata: { [WORK_THREAD_KEY]: { parentThreadId: 'm', status: 'done', members } },
    });

  it('titles a group without the @ of its members', () => {
    expect(group('@Writer @Reviewer Name the newsletter.')).toBe('Name the newsletter.');
    expect(group('@writer and @review, name the newsletter')).toBe('Name the newsletter');
    expect(group('Ask @Writer for a name')).toBe('Ask Writer for a name');
    expect(group('@Writer @Reviewer')).toBe('Writer Reviewer');
  });

  it('keeps any other @', () => {
    expect(group('Update @mastra/core and mail me@writer.com')).toBe(
      'Update @mastra/core and mail me@writer.com',
    );
    expect(group('@Writers guild')).toBe('@Writers guild');
    expect(threadTitle({ title: '@Writer hello' })).toBe('@Writer hello');
  });
});
