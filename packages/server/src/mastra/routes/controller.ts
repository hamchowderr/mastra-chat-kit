// ──────────────────────────────────────────────────────────────────────────
// The kit's own Agent Controller routes, beside Mastra's built-in session routes
// (/api/agent-controller/:controllerId/sessions/..., scoped per user by
// controller-guard.ts), which carry turns, approvals, answers, abort, goal and
// observational memory. These add what the built-ins don't: what a work thread is
// parked on, an approval card's category and preview, and the schedules list.
// ──────────────────────────────────────────────────────────────────────────

import { registerApiRoute } from '@mastra/core/server';
import { SPEAKERS_KEY } from '../lib/group-threads';
import { toScheduleView } from '../lib/schedule-view';
import { workThreadOf } from '../lib/work-thread-info';
import { resourceIdOf } from './resource';
import { sessionForThread } from './thread-session';
import type { ChatServerDeps } from './types';

/** How long an approval card waits for the host's preview before it shows without one. */
export const APPROVAL_PREVIEW_TIMEOUT_MS = 10_000;

/**
 * Enriches a `tool_approval_required` event before it's sent. It carries only the tool's
 * name and arguments; this adds its Mastra `category` (so the UI can offer "Always allow
 * <category> tools"; null means always-allow would approve just this one call) and, when the
 * host supplies `approvalPreview`, a `preview` of what the call would change. A preview that
 * fails or is slow is left out and the card shows the arguments alone.
 */
export function approvalDecorator(
  deps: ChatServerDeps,
  // Fetched only when an approval comes through.
  getController: () => Promise<{ getToolCategory: (opts: { toolName: string }) => string | null }>,
  resourceId?: string,
) {
  // biome-ignore lint/suspicious/noExplicitAny: SSE payloads are heterogeneous AgentControllerEvents
  return async (event: any) => {
    if (event.type !== 'tool_approval_required') return event;
    const decorated = {
      ...event,
      category: (await getController()).getToolCategory({ toolName: event.toolName }),
    };
    if (!deps.approvalPreview) return decorated;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const preview = await Promise.race([
      deps
        .approvalPreview({
          toolName: event.toolName,
          args: event.args,
          ...(resourceId !== undefined ? { resourceId } : {}),
        })
        .catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), APPROVAL_PREVIEW_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    return preview === undefined ? decorated : { ...decorated, preview };
  };
}

/** Whose schedules a request may see: the signed-in user, or without auth the shared one. */
// biome-ignore lint/suspicious/noExplicitAny: the Hono context type is Mastra-internal
async function scheduleOwner(deps: ChatServerDeps, c: any): Promise<string> {
  return resourceIdOf(c) ?? (await deps.getSession()).identity.getResourceId();
}

export const createControllerRoutes = (deps: ChatServerDeps, { agentSeats } = deps) => [
  // What a work thread waits on, for a skin opening it: whether its run is going, and the
  // approvals and questions it is parked on, as the same events the stream would have sent
  // (so the engine folds them like live ones). An ordinary thread waits on nothing here.
  registerApiRoute('/agent-controller/threads/:id/pending', {
    method: 'GET',
    handler: async (c) => {
      const threadId = c.req.param('id');
      const target = await sessionForThread(deps, resourceIdOf(c), threadId);
      if (!target) return c.json({ error: 'not found' }, 404);
      // The mode the thread runs in (Mastra's `currentModeId`), so a chat with a specialist
      // reopens as one (lib/specialist-modes.ts) before any mode event arrives.
      const stored = await target.session.thread.getById({ threadId }).catch(() => null);
      const mode = (stored?.metadata as Record<string, unknown> | undefined)?.currentModeId;
      const modeId = typeof mode === 'string' ? { modeId: mode } : {};
      // A group thread's members (with the mode each speaks in) and who wrote each reply.
      const info = workThreadOf(stored);
      const members = (info?.members ?? []).flatMap((m) => {
        const agent = deps.threadAgents?.find((a) => a.id === m.id);
        return agent ? [{ id: m.id, name: m.name, modeId: agent.modeId }] : [];
      });
      const speakers = (stored?.metadata as Record<string, unknown> | undefined)?.[SPEAKERS_KEY];
      const group = members.length
        ? { members, ...(speakers && typeof speakers === 'object' ? { speakers } : {}) }
        : {};
      // `work` tells the browser which Session to drive: `me::work:<threadId>` or `me`.
      if (!target.work) return c.json({ work: false, running: false, events: [], ...modeId });
      const state = target.session.displayState.get();
      const decorate = approvalDecorator(deps, deps.getAgentController, resourceIdOf(c));
      const events: unknown[] = [];
      for (const a of state.pendingApprovals.values()) {
        if (a.threadId && a.threadId !== threadId) continue;
        events.push(
          await decorate({
            type: 'tool_approval_required',
            toolCallId: a.toolCallId,
            toolName: a.toolName,
            args: a.args,
          }),
        );
      }
      for (const s of state.pendingSuspensions.values()) {
        events.push({
          type: 'tool_suspended',
          toolCallId: s.toolCallId,
          toolName: s.toolName,
          args: s.args,
          suspendPayload: s.suspendPayload,
        });
      }
      return c.json({ work: true, running: state.isRunning, events, ...modeId, ...group });
    },
  }),

  // What an approval card shows beyond the event Mastra's built-in stream sends: the
  // tool's category (for "Always allow") and the host's preview (approvalDecorator).
  // Body: { toolName, args }. Answers { category, preview? }.
  registerApiRoute('/agent-controller/approval-info', {
    method: 'POST',
    handler: async (c) => {
      const body = (await c.req.json().catch(() => null)) as {
        toolName?: unknown;
        args?: unknown;
      } | null;
      if (typeof body?.toolName !== 'string' || !body.toolName) {
        return c.json({ error: 'toolName is required' }, 400);
      }
      const decorate = approvalDecorator(deps, deps.getAgentController, resourceIdOf(c));
      const { category, preview } = await decorate({
        type: 'tool_approval_required',
        toolName: body.toolName,
        args: body.args,
      });
      return c.json({ category: category ?? null, ...(preview !== undefined ? { preview } : {}) });
    },
  }),

  // List the signed-in user's schedules (the Schedules panel). Reads the native
  // `mastra.schedules` service directly — the same service the agent's start_schedule /
  // stop_schedule tools write to — and returns flat agent-schedule views. Read-only: creating/pausing is
  // AGENT-DRIVEN (the user asks the agent), so there's no mutate route here.
  // The Mastra instance comes off the Hono context (`CustomRouteVariables`) rather
  // than an import — importing it from index.ts would be circular.
  registerApiRoute('/agent-controller/schedules', {
    method: 'GET',
    handler: async (c) => {
      // The signed-in user's own schedules only (without auth, the shared user's).
      const resourceId = await scheduleOwner(deps, c);
      const rows = await c.get('mastra').schedules.list({ agentId: deps.agentId, resourceId });
      const schedules = rows
        // biome-ignore lint/suspicious/noExplicitAny: AnySchedule union — agent schedules carry agentId
        .filter((s: any) => s?.agentId)
        .map(toScheduleView)
        .sort((a, b) => a.nextFireAt - b.nextFireAt);
      return c.json({ schedules });
    },
  }),

  // Resume one of the signed-in user's paused schedules (the agent monitor's Resume button).
  // Mastra's own schedules.resume; another user's id reads as not found.
  registerApiRoute('/agent-controller/schedules/:id/resume', {
    method: 'POST',
    handler: async (c) => {
      const resourceId = await scheduleOwner(deps, c);
      const schedules = c.get('mastra').schedules;
      // biome-ignore lint/suspicious/noExplicitAny: AnySchedule union
      const found = (await schedules.get(c.req.param('id'))) as any;
      if (!found?.agentId || found.resourceId !== resourceId) {
        return c.json({ error: 'not found' }, 404);
      }
      return c.json({ schedule: toScheduleView(await schedules.resume(found.id)) });
    },
  }),

  // Which seat each agent has, so its face keeps its shape and color.
  ...(agentSeats
    ? [
        registerApiRoute('/agent-controller/agent-seats', {
          method: 'GET',
          handler: async (c) => c.json({ seats: await agentSeats() }),
        }),
      ]
    : []),
];
