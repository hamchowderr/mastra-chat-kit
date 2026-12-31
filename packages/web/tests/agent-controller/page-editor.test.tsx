import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';
import { moveTargets } from '@/lib/agent-controller/page-edits';
import type { MapPage } from '@/lib/agent-controller/use-knowledge-map';
import { fakeController } from './fake-controller';
import { startOf, totalsOf } from './map-start';

// Changing a page from the map (bead mastra-chat-kit-m7r.7). The fake server keeps the pages
// and their versions, and refuses a change made from an old one, as the real one does.

const page = (id: string, over: Partial<MapPage> = {}): MapPage => ({
  id,
  name: id,
  createdAt: 1,
  updatedAt: 1,
  updatedBy: 'agent:writer',
  notes: 0,
  opens: {},
  ...over,
});
const PAGES = [
  page('refunds'),
  page('loose'),
  page('policies', { topicId: 'policies' }),
  page('late', { topicId: 'policies' }),
  page('diary', { own: true }),
];

type Stored = { version: number; body: string; topicId?: string; notes: string[]; by: string };
let stored: Record<string, Stored>;
let can: { note: boolean; edit: boolean; delete: boolean };
/** Every change sent: "PATCH refunds {…}". */
let sent: string[];

let feed: ((e: MessageEvent) => void) | undefined;
class FakeEventSource {
  onerror = null;
  constructor(public url: string) {}
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    if (this.url.includes('knowledge') && type === 'snapshot') feed = fn;
  }
  close() {}
}

function answer(method: string, path: string, body: string | undefined): Response {
  const [, id = '', notes, version] =
    path.match(/pages\/([^/?]+)(\/notes)?(?:\?version=(\d+))?$/) ?? [];
  const now = stored[id];
  if (!now) return Response.json({ error: 'Page not found' }, { status: 404 });
  if (method === 'GET') {
    const { notes: texts, by, ...rest } = now;
    return Response.json({
      page: { ...PAGES.find((p) => p.id === id), ...rest, updatedBy: by },
      notes: texts.map((text) => ({ id: text, text, by: 'user:me', at: 1 })),
      mentions: [],
      linksTo: [],
      linkedFrom: [],
      linkedFromTotal: 0,
      related: [],
      changes: [],
      opens: [],
      can,
    });
  }
  sent.push(`${method} ${id} ${body ?? version}`);
  const change = JSON.parse(body ?? '{}');
  if (notes) {
    if (change.text.length > 40)
      return Response.json({ error: 'Note exceeds the 250 token limit' }, { status: 400 });
    now.notes.push(change.text);
    return Response.json({ ok: true });
  }
  if ((change.version ?? Number(version)) !== now.version)
    return Response.json({ error: 'This page just changed.', conflict: true }, { status: 409 });
  if (method === 'DELETE') delete stored[id];
  else {
    now.version += 1;
    now.by = 'user:me';
    if ('body' in change) now.body = change.body;
    if ('topicId' in change) now.topicId = change.topicId ?? undefined;
  }
  return Response.json({ ok: true });
}

/** Someone else's change, made while the panel is open. */
const agentWrites = (over: Partial<Stored>) => {
  const now = stored.refunds as Stored;
  Object.assign(now, { by: 'agent:writer', ...over, version: now.version + 1 });
};
const liveUpdate = () =>
  act(async () => feed?.({ data: JSON.stringify(startOf(PAGES)) } as MessageEvent));

const panel = () => within(screen.getByRole('complementary'));
const button = (name: string) => panel().getByRole('button', { name });
const open = async (id: string) => {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${id}\\.`) }));
  await panel().findByRole('region', { name: 'Changes' });
};
const type = (label: string, value: string) =>
  fireEvent.change(panel().getByLabelText(label), { target: { value } });

beforeEach(async () => {
  stored = Object.fromEntries(
    PAGES.map((p) => [p.id, { version: 1, body: 'first text', notes: [], by: 'agent:writer' }]),
  );
  can = { note: true, edit: true, delete: true };
  sent = [];
  fakeController({});
  const others = globalThis.fetch;
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
    String(url).includes('/knowledge/pages/')
      ? answer(init?.method ?? 'GET', String(url), init?.body as string | undefined)
      : others(url, init),
  );
  render(<KnowledgeMap />);
  await liveUpdate();
  await open('refunds');
});
afterEach(() => vi.unstubAllGlobals());

describe('changing a page from the map', () => {
  it('saves new text, shows it, and hands the focus back', async () => {
    fireEvent.click(button('Edit'));
    expect(panel().getByLabelText('Text of refunds')).toHaveFocus();
    expect(panel().getByLabelText('Text of refunds')).toHaveValue('first text');
    type('Text of refunds', 'better text');
    fireEvent.click(button('Save changes'));
    expect(await panel().findByText(/^Saved\. Your agents now use this text/)).toBeInTheDocument();
    expect(await panel().findByText('better text')).toBeInTheDocument();
    expect(panel().queryByRole('alert')).toBeNull();
    expect(button('Edit')).toHaveFocus();
    expect(sent).toEqual(['PATCH refunds {"version":1,"body":"better text"}']);
  });

  it('says what saving does, next to the field', () => {
    fireEvent.click(button('Edit'));
    expect(panel().getByLabelText('Text of refunds')).toHaveAccessibleDescription(
      /Your agents use your text the next time they read this page\./,
    );
  });

  it('never shows a link’s code, and saves it again', async () => {
    Object.assign(stored.loose as Stored, {
      body: '# loose\n\nAsk first. See [[org:x#gone/late|the policy]].',
    });
    await open('loose');
    fireEvent.click(button('Edit'));
    const field = panel().getByLabelText('Text of loose');
    expect(field).toHaveValue('Ask first. See the policy.');
    fireEvent.change(field, { target: { value: 'Always ask first. See the policy.' } });
    fireEvent.click(button('Save changes'));
    await panel().findByText(/^Saved\./);
    expect(stored.loose?.body).toBe(
      '# loose\n\nAlways ask first. See [[org:x#gone/late|the policy]].',
    );
  });

  const versions = async () => ({
    mine: await panel().findByRole('region', { name: 'Your version' }),
    theirs: panel().getByRole('region', { name: 'Writer’s version' }),
  });
  const marked = (version: HTMLElement) =>
    [...version.querySelectorAll('mark')].map((el) => el.textContent);

  it('writes over nothing: a change found on saving shows both versions, and the person picks', async () => {
    fireEvent.click(button('Edit'));
    type('Text of refunds', 'first text by me');
    agentWrites({ body: 'first words' });
    fireEvent.click(button('Save changes'));
    const { mine, theirs } = await versions();
    expect(panel().getByText(/^Writer saved a change to this page while you were/)).toHaveFocus();
    expect(marked(mine)).toEqual(['text by me']);
    expect(marked(theirs)).toEqual(['words']);
    expect(stored.refunds?.body).toBe('first words');

    // Going on with it keeps the text, and saving asks again.
    fireEvent.click(button('Keep editing mine'));
    expect(panel().getByLabelText('Text of refunds')).toHaveValue('first text by me');
    expect(panel().getByLabelText('Text of refunds')).toHaveFocus();
    type('Text of refunds', 'mine');
    fireEvent.click(button('Save changes'));
    await versions();
    expect(stored.refunds?.body).toBe('first words');

    fireEvent.click(button('Use mine'));
    await waitFor(() => expect(stored.refunds?.body).toBe('mine'));
    expect(await panel().findByText(/^Saved\./)).toBeInTheDocument();
    expect(button('Edit')).toHaveFocus();
  });

  it('lets a keyboard reach a long version, and adds no stop for a short one', async () => {
    fireEvent.click(button('Edit'));
    type('Text of refunds', 'mine');
    agentWrites({ body: 'A long text. '.repeat(40) });
    fireEvent.click(button('Save changes'));
    const { mine, theirs } = await versions();
    expect(theirs.querySelector('p')).toHaveAttribute('tabindex', '0');
    expect(mine.querySelector('p')).not.toHaveAttribute('tabindex');
  });

  it('tells of a change while the person is still writing, and can keep that version', async () => {
    fireEvent.click(button('Edit'));
    type('Text of refunds', 'mine');
    agentWrites({ body: 'the agent’s text' });
    await liveUpdate();
    expect(await panel().findByRole('alert')).toHaveTextContent(/Writer just saved a change/);
    // The field stays where it is: nothing jumps while typing.
    expect(panel().getByLabelText('Text of refunds')).toHaveValue('mine');
    fireEvent.click(button('Save changes'));
    await versions();
    fireEvent.click(button('Use Writer’s'));
    expect(await panel().findByText('the agent’s text')).toBeInTheDocument();
    expect(panel().getByText('Kept Writer’s version. Your text was not saved.')).toBeVisible();
    expect(sent).toEqual([]);
  });

  it('saves without asking when the page was only moved meanwhile', async () => {
    fireEvent.click(button('Edit'));
    type('Text of refunds', 'mine');
    agentWrites({ topicId: 'policies' });
    fireEvent.click(button('Save changes'));
    expect(await panel().findByText(/^Saved\. Your agents now use this text/)).toBeInTheDocument();
    expect(stored.refunds).toMatchObject({ body: 'mine', topicId: 'policies' });
  });

  it('keeps unsaved text while another page is open', async () => {
    fireEvent.click(button('Edit'));
    type('Text of refunds', 'half a sentence');
    await open('loose');
    expect(panel().queryByLabelText('Text of refunds')).toBeNull();
    await open('refunds');
    expect(panel().getByLabelText('Text of refunds')).toHaveValue('half a sentence');
  });

  it('moves a page under a topic, and out again', async () => {
    fireEvent.click(button('Move'));
    expect(button('Move page')).toBeDisabled();
    type('Topic', 'policies');
    fireEvent.click(button('Move page'));
    expect(await panel().findByText('Moved to policies.')).toBeInTheDocument();
    expect(stored.refunds?.topicId).toBe('policies');
    fireEvent.click(button('Move'));
    expect(panel().getByLabelText('Topic')).toHaveValue('policies');
    type('Topic', '');
    fireEvent.click(button('Move page'));
    expect(await panel().findByText('Moved out of its topic.')).toBeInTheDocument();
    expect(stored.refunds?.topicId).toBeUndefined();
  });

  it('adds a note; one the server refuses stays, with the reason', async () => {
    fireEvent.click(button('Add a note'));
    const long = 'too long '.repeat(10);
    type('Your note', long);
    fireEvent.click(button('Add note'));
    expect(await panel().findByRole('alert')).toHaveTextContent('250 token limit');
    expect(panel().getByLabelText('Your note')).toHaveValue(long);
    type('Your note', 'Ask first');
    fireEvent.click(button('Add note'));
    expect(await panel().findByText('Note added.')).toBeInTheDocument();
    expect(await panel().findByText('Ask first')).toBeInTheDocument();
  });

  it('deletes only after a second press, and closes the page', async () => {
    fireEvent.click(button('Delete'));
    expect(button('Cancel')).toHaveFocus();
    expect(sent).toEqual([]);
    fireEvent.click(button('Delete page'));
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    expect(sent).toEqual(['DELETE refunds 1']);
    expect(screen.getByRole('searchbox')).toHaveFocus();
  });

  it('does not delete a page that changed since it was read', async () => {
    agentWrites({ body: 'new and useful' });
    fireEvent.click(button('Delete'));
    fireEvent.click(button('Delete page'));
    expect(await panel().findByRole('alert')).toHaveTextContent('This page just changed');
    expect(await panel().findByText('new and useful')).toBeInTheDocument();
    expect(stored.refunds).toBeDefined();
  });

  it('offers only what the person may do', async () => {
    can = { note: true, edit: false, delete: false };
    await open('loose');
    expect(button('Add a note')).toBeInTheDocument();
    for (const name of ['Edit', 'Move', 'Delete'])
      expect(panel().queryByRole('button', { name })).toBeNull();
    can = { note: false, edit: false, delete: false };
    await open('late');
    expect(panel().getByText('You can read this page, not change it.')).toBeInTheDocument();
  });
});

describe('moveTargets', () => {
  it('lists topics and top pages of the page’s own kind', () => {
    const { topics, others } = moveTargets(PAGES[0] as MapPage, totalsOf(PAGES).topics, PAGES);
    expect(topics.map((p) => p.id)).toEqual(['policies']);
    expect(others.map((p) => p.id)).toEqual(['loose']);
  });
});
