// ──────────────────────────────────────────────────────────────────────────
// Knowledge search for the signed-in user (the workbench's Knowledge tab).
//
// Mastra's own /api/knowledge routes serve Studio's explorer: they read everything
// (index.ts sets the principals to 'all' behind the operator's auth) and search by
// keyword only. This route is for the end user: it reads only what that user's runs can
// read, the shared org scope and their own resource scope, and calls
// `Knowledge.searchPages()`, which blends keyword and semantic results when the instance
// has a vector store and embedder (core 1.90).
// ──────────────────────────────────────────────────────────────────────────

import { knowledgeScopeAddress } from '@mastra/core/knowledge';
import { registerApiRoute } from '@mastra/core/server';
import { resourceIdOf } from './resource';
import type { ChatServerDeps } from './types';

/** How many hits the panel asks for at most. searchPages caps at 100. */
export const KNOWLEDGE_SEARCH_LIMIT = 20;

/** One hit as the panel shows it: the page, and the note when a note matched. */
export type KnowledgeHitView = {
  pageId: string;
  name: string;
  description?: string;
  /** The start of the page body, or the matching note's text. */
  excerpt: string;
  /** True when the user's own scope holds it, false for the shared pages. */
  own: boolean;
  note: boolean;
};

const EXCERPT_CHARS = 240;

function excerptOf(text: string | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS - 1)}…` : flat;
}

export const createKnowledgeRoutes = (deps: ChatServerDeps) => {
  const knowledge = deps.knowledge;
  if (!knowledge) return [];
  return [
    registerApiRoute('/agent-controller/knowledge/search', {
      method: 'GET',
      handler: async (c) => {
        const query = (c.req.query('q') ?? '').trim();
        if (!query) return c.json({ hits: [] });
        const resourceAddress = knowledgeScopeAddress('resource:$resourceId', {
          resourceId: resourceIdOf(c) ?? knowledge.defaultResourceId,
        });
        // The read comes from the signed-in user, never from the request.
        const read = await knowledge.instance.readScopeFor([knowledge.orgScope, resourceAddress]);
        const [hits, ownScopes] = await Promise.all([
          knowledge.instance.searchPages({ query, read, limit: KNOWLEDGE_SEARCH_LIMIT }),
          // The user's own scope page, to mark their hits. None until they keep something.
          knowledge.instance.getStorage().then((s) => s.getScopesByAddress([resourceAddress])),
        ]);
        const own = new Set(ownScopes.map((p) => p.id));
        const views: KnowledgeHitView[] = hits.map((h) => ({
          pageId: h.page.id,
          name: h.page.name,
          ...(h.page.description ? { description: h.page.description } : {}),
          excerpt: excerptOf(h.type === 'note' ? h.note.text : h.page.body),
          own: own.has(h.page.scopeId),
          note: h.type === 'note',
        }));
        return c.json({ hits: views });
      },
    }),
  ];
};
