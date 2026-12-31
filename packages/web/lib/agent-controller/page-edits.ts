// A person's changes to a knowledge page (bead mastra-chat-kit-m7r.7), through the kit's own
// routes (server routes/knowledge-map.ts). Each names the version it was made from, so the
// server refuses to write over a newer one. No UI.

import type { MapPage, MapTopic } from './use-knowledge-map';

export type EditAnswer = { ok: true } | { ok: false; error: string; conflict: boolean };

/** Text being edited: what it started from, so a change made meanwhile shows. */
export type Draft = { text: string; original: string };

async function send(path: string, method: string, body?: unknown): Promise<EditAnswer> {
  const failed = (error: string, conflict = false): EditAnswer => ({ ok: false, error, conflict });
  try {
    const res = await fetch(`/api/agent-controller/knowledge/pages/${path}`, {
      method,
      ...(body
        ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
        : {}),
    });
    if (res.ok) return { ok: true };
    const why = (await res.json().catch(() => ({}))) as { error?: string; conflict?: boolean };
    return failed(why.error ?? 'That didn’t go through. Try again.', why.conflict);
  } catch {
    return failed('The server can’t be reached. Try again.');
  }
}

const at = encodeURIComponent;

export const savePageText = (id: string, version: number, body: string) =>
  send(at(id), 'PATCH', { version, body });

/** `topicId` null: under no topic. */
export const movePageTo = (id: string, version: number, topicId: string | null) =>
  send(at(id), 'PATCH', { version, topicId });

export const addPageNote = (id: string, text: string) => send(`${at(id)}/notes`, 'POST', { text });

export const deletePage = (id: string, version: number) =>
  send(`${at(id)}?version=${version}`, 'DELETE');

/**
 * Where a page can go: the topics, and the top pages that would become one. Only within its
 * own kind of pages: a shared page stays shared, a person's own stays theirs.
 */
export function moveTargets(
  page: MapPage,
  topics: MapTopic[],
  pages: MapPage[],
): { topics: MapTopic[]; others: MapPage[] } {
  const near = <T extends Pick<MapTopic, 'id' | 'name' | 'own' | 'test'>>(all: T[]) =>
    all
      .filter((p) => p.id && p.id !== page.id && p.own === page.own && p.test === page.test)
      .sort((a, b) => a.name.localeCompare(b.name));
  return { topics: near(topics), others: near(pages.filter((p) => p.topicId === undefined)) };
}
