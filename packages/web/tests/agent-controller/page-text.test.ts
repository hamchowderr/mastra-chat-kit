import { describe, expect, it } from 'vitest';
import { editableText, savedText } from '@/lib/agent-controller/page-text';
import { changedParts } from '@/lib/agent-controller/text-diff';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';

// A page's text as a person edits it (bead mastra-chat-kit-m7r.10).

const page = (id: string, name: string): MapPage => ({
  id,
  name,
  path: `orders/${id}`,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'host',
  notes: 0,
  opens: {},
});
const PAGE = page('returns', 'Returns');
const PAGES = [PAGE, page('refunds', 'Refunds'), page('gift', 'Gift cards')];
const BODY =
  '# Returns\n\nRefunds take a day. See [[org:x#orders/refunds]], [[org:x#orders/gift|cards]] and [[org:x#orders/gone]].';
const edit = (change: (text: string) => string, body = BODY) =>
  savedText(body, change(editableText(body, PAGE, PAGES).text), PAGE, PAGES);

describe('editing a page’s text', () => {
  it('shows names instead of link codes, and not the heading that repeats the name', () => {
    expect(editableText(BODY, PAGE, PAGES).text).toBe(
      'Refunds take a day. See Refunds, cards and gone.',
    );
    expect(editableText('# Other\ntext', PAGE, PAGES).text).toBe('# Other\ntext');
    const code = 'Write `[[org:x#orders/refunds]]` for a link to [[org:x#orders/refunds]]';
    expect(editableText(code, PAGE, PAGES).text).toBe(
      'Write `[[org:x#orders/refunds]]` for a link to Refunds',
    );
    expect(edit((t) => `${t}.`, code)).toBe(`${code}.`);
  });

  it('saves an unchanged text as it was', () => {
    expect(edit((t) => t)).toBe(BODY);
  });

  it('keeps every link, and makes none of a name that was plain text', () => {
    expect(edit((t) => `New. ${t.replace('a day', 'two days')} More Refunds.`)).toBe(
      `# Returns\n\nNew. Refunds take two days. See [[org:x#orders/refunds]], [[org:x#orders/gift|cards]] and [[org:x#orders/gone]]. More Refunds.`,
    );
    expect(edit((t) => t.replace('Refunds take a day. ', ''))).toBe(
      '# Returns\n\nSee [[org:x#orders/refunds]], [[org:x#orders/gift|cards]] and [[org:x#orders/gone]].',
    );
  });

  it('lets go of a link whose name was removed, and follows one that was moved', () => {
    expect(edit((t) => t.replace('Refunds, cards', 'nothing'))).toBe(
      '# Returns\n\nRefunds take a day. See nothing and [[org:x#orders/gone]].',
    );
    const two = 'First we check it for damage. Then see [[org:x#orders/gift]].';
    expect(edit(() => 'Then see Gift cards. First we check it for damage.', two)).toBe(
      'Then see [[org:x#orders/gift]]. First we check it for damage.',
    );
  });
});

describe('the differences between two versions', () => {
  const marked = (a: string, b: string) =>
    changedParts(a, b)
      .map((p) => (p.changed ? `<${p.text}>` : p.text))
      .join('');

  it('marks only the words the other one does not have', () => {
    const [mine, theirs] = ['back within 45 days. Ask', 'back within 30 days, with the receipt.'];
    expect(marked(mine, theirs)).toBe('back within <45> days. <Ask>');
    expect(marked(theirs, mine)).toBe('back within <30> days<, with the receipt>.');
    expect(marked('same text', 'same text')).toBe('same text');
    expect(marked('all new', '')).toBe('<all new>');
  });

  it('copes with two long texts that share nothing', () => {
    const text = (word: string) => Array.from({ length: 4000 }, (_, i) => `${word}${i}`).join(' ');
    expect(changedParts(text('a'), text('b')).some((p) => !p.changed && p.text.trim())).toBe(false);
  });
});
