'use client';

// The specialists a person can talk to directly: the server's controller modes named
// `as-<id>` (server lib/specialist-modes.ts `specialistModeId`), read from Mastra's built-in
// `GET /agent-controller/:id/modes` (client-js `listModes`, which returns each mode's id
// and name only, so the id carries who it is). A chat sent in one of those
// modes is a conversation with that specialist; Mastra keeps the mode on the thread
// (`currentModeId`) and restores it when the thread is opened again.

import { useEffect, useState } from 'react';
import { chatController } from './controller-session';

export type Specialist = {
  /** The specialist's own id (`code`, `writer`, …), as the monitor's agent ids. */
  id: string;
  /** The controller mode a turn is sent in to reach it. */
  modeId: string;
  name: string;
};

type ModeInfo = { id: string; name?: string | undefined };

/** The prefix of a specialist's mode id (server `specialistModeId`). */
export const SPECIALIST_MODE_PREFIX = 'as-';

/** The modes that are specialists, in the server's order. Exported for tests. */
export function specialistsOf(modes: readonly ModeInfo[]): Specialist[] {
  return modes.flatMap((m) => {
    if (!m.id.startsWith(SPECIALIST_MODE_PREFIX)) return [];
    const id = m.id.slice(SPECIALIST_MODE_PREFIX.length);
    return id ? [{ id, modeId: m.id, name: m.name ?? id }] : [];
  });
}

/** The specialists, once loaded (empty before, or when the server offers none). */
export function useSpecialists(): Specialist[] {
  const [list, setList] = useState<Specialist[]>([]);
  useEffect(() => {
    let live = true;
    chatController()
      .listModes()
      .then((modes) => {
        if (live) setList(specialistsOf(modes));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return list;
}

/**
 * Who a chat is with: in a chat that has started, the specialist whose mode the session
 * reports (`activeMode`); in a new one, the one the person picked. Undefined is the chat.
 */
export function talkingTo(
  specialists: readonly Specialist[],
  started: boolean,
  activeMode: string | null,
  picked: string | undefined,
): Specialist | undefined {
  // A transcript reloaded from history has no mode event yet: the pick still holds then.
  const modeId = started ? (activeMode ?? picked) : picked;
  return specialists.find((s) => s.modeId === modeId);
}
