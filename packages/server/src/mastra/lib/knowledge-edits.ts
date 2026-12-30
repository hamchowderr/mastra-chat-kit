/**
 * # A person's changes to Knowledge pages (bead mastra-chat-kit-m7r.7)
 *
 * Edit a page's text, put it under another topic, add a note, delete it: from the knowledge
 * map, saved to the database with the person as the author. No file is written.
 *
 * Mastra's host writes check no access (knowledge/index.d.ts, core 1.91: "No run scopes and no
 * access rules are checked"), so every change here first asks `explainAccess` for the role a
 * run of this person's would have on the page, and needs what the agents' own knowledge_*
 * tools need: contributor for a note, editor for text and moves, owner to delete.
 */

import { type Knowledge, type KnowledgePage, knowledgeScopeAddress } from '@mastra/core/knowledge';

export type PageRights = { note: boolean; edit: boolean; delete: boolean };

/** Why a change was not made. `conflict`: the page changed since the person read it. */
export type EditRefusal = {
  status: 400 | 403 | 404 | 409;
  error: string;
  conflict?: true;
};
export type EditResult = { ok: true } | EditRefusal;

export type KnowledgeEditsConfig = {
  knowledge: Pick<
    Knowledge,
    | 'explainAccess'
    | 'readScopeFor'
    | 'getStorage'
    | 'upsertPage'
    | 'movePage'
    | 'removePage'
    | 'addNote'
  >;
  /** The scopes everyone holds: the shared pages, and the test pages when they are on. */
  sharedScopes: string[];
  /**
   * The one person using a server without sign-in. The shared pages are theirs, so they may
   * delete them; with several users nobody deletes a page for all of them.
   */
  soleUserId?: string;
};

const NOT_FOUND: EditRefusal = { status: 404, error: 'Page not found' };
const NOT_ALLOWED: EditRefusal = { status: 403, error: 'You can’t change this page.' };
const CHANGED: EditRefusal = {
  status: 409,
  error: 'This page changed since you opened it.',
  conflict: true,
};

export function createKnowledgeEdits({
  knowledge,
  sharedScopes,
  soleUserId,
}: KnowledgeEditsConfig) {
  /** The page as this person reads it, where it is, and what they may do with it. */
  async function open(pageId: string, resourceId: string) {
    const own = knowledgeScopeAddress('resource:$resourceId', { resourceId });
    const principals = [...sharedScopes, own];
    const [storage, read] = await Promise.all([
      knowledge.getStorage(),
      knowledge.readScopeFor(principals),
    ]);
    const page = await storage.getPage({ id: pageId, read });
    if (!page || page.isScope) return undefined;
    const access = await knowledge.explainAccess(principals, { page: pageId });
    if (!access.role || !access.page) return undefined;

    const chain: KnowledgePage[] = [page];
    for (;;) {
      const parentId = chain[0]?.parentId;
      if (!parentId || parentId === page.scopeId) break;
      const parent = await storage.getPage({ id: parentId, read });
      if (!parent) break;
      chain.unshift(parent);
    }
    const keys = chain.map((p) => p.key);
    // Mastra's host writes find a page by its keys. Every page an agent writes has them.
    const path = keys.every(Boolean) ? keys.join('/') : undefined;
    const editor = access.role === 'editor' || access.role === 'owner';
    const rights: PageRights = {
      note: Boolean(path) && (editor || access.role === 'contributor'),
      edit: Boolean(path) && editor,
      delete: Boolean(path) && (access.role === 'owner' || (editor && resourceId === soleUserId)),
    };
    return {
      storage,
      read,
      page,
      rights,
      at: { scope: access.page.scope, path: path ?? '' },
      author: `user:${resourceId}`,
    };
  }

  type Opened = NonNullable<Awaited<ReturnType<typeof open>>>;

  /** Runs `change` when the person may make it, with Mastra's refusals as results. */
  async function attempt(
    pageId: string,
    resourceId: string,
    right: keyof PageRights,
    change: (opened: Opened) => Promise<EditRefusal | undefined>,
  ): Promise<EditResult> {
    const opened = await open(pageId, resourceId);
    if (!opened) return NOT_FOUND;
    if (!opened.rights[right]) return NOT_ALLOWED;
    try {
      return (await change(opened)) ?? { ok: true };
    } catch (error) {
      const { name, message } = error as Error;
      if (name === 'KnowledgeConflictError') return CHANGED;
      if (name === 'KnowledgeTokenBoundError') return { status: 400, error: message };
      throw error;
    }
  }

  return {
    async rights(pageId: string, resourceId: string): Promise<PageRights> {
      return (
        (await open(pageId, resourceId))?.rights ?? { note: false, edit: false, delete: false }
      );
    },

    /** Replace the page's text. `version` is the one the person started from. */
    saveText: (pageId: string, resourceId: string, version: number, body: string) =>
      attempt(pageId, resourceId, 'edit', async ({ at, author, page }) => {
        const expected = { id: pageId, version };
        await knowledge.upsertPage({ ...at, name: page.name, body, author, expected });
        return undefined;
      }),

    /** Put the page under the top page `topicId`, or under none. */
    moveTo: (pageId: string, resourceId: string, version: number, topicId: string | null) =>
      attempt(pageId, resourceId, 'edit', async ({ at, author, page, storage, read }) => {
        const topic = topicId ? await storage.getPage({ id: topicId, read }) : undefined;
        // A topic is a top page of the same scope. Anything else reads as not there.
        if (topicId && (!topic?.key || topic.isScope || topic.parentId !== page.scopeId)) {
          return { status: 404, error: 'Topic not found' };
        }
        if (page.parentId === (topic?.id ?? page.scopeId)) return undefined;
        if (topicId === pageId) return { status: 400, error: 'A page can’t be its own topic.' };
        const path = [...(topic?.key ? [topic.key] : []), page.key ?? ''];
        if (await storage.getPageByPath({ scopeId: page.scopeId, path, read })) {
          return { status: 409, error: 'A page with the same address is already there.' };
        }
        const parent = topic?.key ? { parent: topic.key } : {};
        const expected = { id: pageId, version };
        await knowledge.movePage({ ...at, ...parent, author, expected });
        return undefined;
      }),

    addNote: (pageId: string, resourceId: string, text: string) =>
      attempt(pageId, resourceId, 'note', async ({ at, author }) => {
        await knowledge.addNote({ ...at, text, author });
        return undefined;
      }),

    remove: (pageId: string, resourceId: string, version: number) =>
      attempt(pageId, resourceId, 'delete', async ({ at, author, storage, read }) => {
        const under = await storage.countChildPages({ parentIds: [pageId], read });
        if (under[pageId]) {
          return { status: 409, error: 'This page has pages under it. Move or delete them first.' };
        }
        await knowledge.removePage({ ...at, author, expected: { id: pageId, version } });
        return undefined;
      }),
  };
}

export type KnowledgeEdits = ReturnType<typeof createKnowledgeEdits>;
