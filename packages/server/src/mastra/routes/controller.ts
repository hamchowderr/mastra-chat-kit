// ──────────────────────────────────────────────────────────────────────────
// The Agent Controller run surface: the SSE stream, the two human-in-the-loop
// resolvers (tool approval + tool suspension), and the read-only views the web
// panels hydrate from (goal, observational memory, schedules).
//
// Modes (Chat / Plan) are configured on the controller (lib/agent-controller.ts).
// There's no separate switch route: a turn names its mode in the /stream body (the
// composer's Plan toggle), and approving a plan switches Plan → Chat by itself
// (the mode's `transitionsTo`). The agent can still plan unprompted from Chat mode by
// calling the built-in submit_plan.
// ──────────────────────────────────────────────────────────────────────────

import { RequestContext } from '@mastra/core/request-context';
import { registerApiRoute } from '@mastra/core/server';
import { CONNECTORS_OFF_KEY, readConnectorsOff } from '../lib/connectors-off';
import { TIME_ZONE_KEY } from '../lib/time-zone';
import { resourceIdOf } from './resource';
import { sessionEventStream } from './session-sse';
import { streamBodyLimit, streamBodySchema, timeZone } from './stream-body';
import { sessionForThread } from './thread-session';
import type { ChatServerDeps } from './types';

/**
 * A turn's request context: the composer's Search toggle, the browser's time zone, and the
 * connectors turned off for this chat.
 */
function turnRequestContext({
  webSearch,
  timeZone,
  connectorsOff,
}: {
  // `| undefined` so callers can pass a parsed-but-absent field under
  // exactOptionalPropertyTypes (consumers compile with it).
  webSearch?: boolean | undefined;
  timeZone?: string | undefined;
  connectorsOff?: string[] | undefined;
}) {
  const requestContext = new RequestContext();
  if (webSearch === true) requestContext.set('webSearch', true);
  if (timeZone) requestContext.set(TIME_ZONE_KEY, timeZone);
  if (connectorsOff?.length) requestContext.set(CONNECTORS_OFF_KEY, connectorsOff);
  return requestContext;
}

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

export const createControllerRoutes = (deps: ChatServerDeps) => [
  // Agent Controller endpoint: POST /agent-controller/stream → SSE of AgentControllerEvents.
  // Body: { text: string, threadId?: string }. The AgentController wraps the same
  // chatAgent but emits the richer orchestration surface (sessions, modes,
  // approvals, subagents, tasks) the AI SDK UIMessage stream can't carry.
  // The web `agent-controller` transport maps these events onto the same elements.
  registerApiRoute('/agent-controller/stream', {
    method: 'POST',
    // Cap the body before it is read: attachments are inline data URLs.
    middleware: streamBodyLimit,
    handler: async (c) => {
      // Checked before the session is touched: shape, attachment schemes, media types
      // and sizes (./stream-body.ts). A bad body is a 400, never a 500.
      const parsed = streamBodySchema.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) {
        return c.json({ error: parsed.error.issues[0]?.message ?? 'invalid body' }, 400);
      }
      const { text, threadId, model, mode, webSearch, files, timeZone, connectorsOff } =
        parsed.data;
      // Route the composer's "Search" toggle through the request context (not the
      // user message) so the agent's dynamic instructions flip into browse-the-web
      // mode — driving the workspace browser the Browser panel screencasts.
      // The browser's time zone rides the same way, for today's date (lib/turn-context.ts).
      const requestContext = turnRequestContext({ webSearch, timeZone, connectorsOff });
      // Map the composer's attachments onto sendMessage's file shape ({ data, ... }).
      // `createMessageInput` accepts a data URL as `data` for both text and binary parts.
      const messageFiles = files?.length
        ? files.map((f) => ({
            data: f.url,
            mediaType: f.mediaType,
            ...(f.filename ? { filename: f.filename } : {}),
          }))
        : undefined;

      // A work thread runs on its own Session (./thread-session.ts); any other thread on the
      // user's.
      const target = await sessionForThread(deps, resourceIdOf(c), threadId);
      if (!target) return c.json({ error: 'thread not found' }, 404);
      const { session } = target;
      // Resume the given thread, or start a fresh thread when none is sent. No
      // placeholder title — the sidebar derives the display title from the first
      // user message (chat-app convention) until AI titling lands (see 698.11).
      if (target.work) {
        // Its run belongs to the thread; a second message would cut in on it.
        if (session.displayState.get().isRunning) {
          return c.json({ error: 'this thread is still working' }, 409);
        }
        if (session.thread.getId() !== threadId && threadId) {
          await session.thread.switch({ threadId });
        }
      } else if (threadId) {
        // Only this user's own threads can be resumed.
        if (!(await session.thread.list()).some((t) => t.id === threadId)) {
          return c.json({ error: 'thread not found' }, 404);
        }
        await session.thread.switch({ threadId });
      } else {
        await session.thread.create();
      }
      const activeThreadId = session.thread.requireId();
      const agentController = await deps.getAgentController();

      return sessionEventStream({
        session,
        signal: c.req.raw.signal,
        // Approval cards get the tool's category and the host's preview (approvalDecorator).
        decorate: approvalDecorator(deps, async () => agentController, resourceIdOf(c)),
        // Hand the client the active thread id so it can continue the conversation.
        prelude: [{ type: '__thread__', threadId: activeThreadId }],
        run: async () => {
          // Honor the composer's model pick (validated against MODEL_ALLOWLIST).
          // Switching here — inside the subscribed
          // stream — lets the resulting `model_changed` event flow to the client too.
          if (model && deps.modelAllowlist.has(model)) {
            await session.model.switch(model);
          }
          // Same for the mode: switching inside the stream sends `mode_changed` too. Switched
          // (and so saved on the thread) even when the Session is already in it, so a chat
          // opened later in another mode comes back in this one. A work thread keeps the
          // mode it was started in (lib/work-threads.ts), whatever the request names.
          if (mode && !target.work && agentController.listModes().some((m) => m.id === mode)) {
            await session.mode.switch({ modeId: mode });
          }
          await session.sendMessage({
            content: text,
            ...(messageFiles ? { files: messageFiles } : {}),
            requestContext,
          });
        },
      });
    },
  }),

  // Agent Controller HITL: POST /agent-controller/approve resolves a parked tool-approval
  // gate. The matching /agent-controller/stream call is suspended at the gate; responding
  // here resumes it and the continuation events flow on that still-open SSE.
  // Body: { decision, toolCallId }. `toolCallId` (from the `tool_approval_required`
  // event) names the gate: core answers only the gate it names, so a missing or stale id
  // resolves nothing. Such an answer is a 409 carrying core's reason ('not_pending' |
  // 'stale_tool_call' | 'aborting'), never a silent `ok`.
  registerApiRoute('/agent-controller/approve', {
    method: 'POST',
    handler: async (c) => {
      const body = await c.req
        .json<{ decision?: unknown; toolCallId?: unknown; threadId?: unknown }>()
        .catch(() => undefined);
      const decision = body?.decision;
      if (
        decision !== 'approve' &&
        decision !== 'decline' &&
        decision !== 'always_allow_category'
      ) {
        return c.json({ error: 'decision must be approve | decline | always_allow_category' }, 400);
      }
      const toolCallId = body?.toolCallId;
      if (typeof toolCallId !== 'string' || !toolCallId) {
        return c.json({ error: 'toolCallId is required: the id of the pending approval' }, 400);
      }
      // A gate parked in a work thread is answered on that thread's Session.
      const target = await sessionForThread(deps, resourceIdOf(c), body?.threadId);
      if (!target) return c.json({ error: 'thread not found' }, 404);
      const result = target.session.respondToToolApproval({ decision, toolCallId });
      if (!result.accepted) {
        return c.json(
          { error: `approval not accepted: ${result.reason}`, reason: result.reason },
          409,
        );
      }
      return c.json({ ok: true });
    },
  }),

  // Agent Controller HITL: POST /agent-controller/answer resolves a parked tool SUSPENSION —
  // the agent-driven `ask_user` flow, or a submitted plan (`plan`: approve / reject it). When a request is ambiguous the agent calls
  // the built-in `ask_user`, which suspends the tool and ENDS the run
  // (`agent_end` reason 'suspended'), so the /agent-controller/stream SSE has closed.
  // Posting the answer resumes the SAME suspended tool, and this response streams
  // the resumed run's events as SSE, the same shape /stream sends (mastra-chat-kit-ymk).
  // `answer` is a string (free-text / single choice) or string[] (multi-select
  // labels); `toolCallId` selects which prompt to resolve when several are pending.
  registerApiRoute('/agent-controller/answer', {
    method: 'POST',
    handler: async (c) => {
      const body = await c.req.json<{
        answer?: string | string[];
        // A decision on a `submit_plan` suspension. Core routes it through plan approval:
        // 'approved' switches to the mode's `transitionsTo` and resumes the agent on the
        // plan; 'rejected' resumes it with the (optional) feedback to revise by.
        plan?: { action?: string; feedback?: string };
        toolCallId?: string;
        timeZone?: string;
        threadId?: string;
        connectorsOff?: unknown;
      }>();
      const { answer, plan, toolCallId } = body;
      let resumeData: string | string[] | { action: 'approved' | 'rejected'; feedback?: string };
      if (plan !== undefined) {
        if (plan?.action !== 'approved' && plan?.action !== 'rejected') {
          return c.json({ error: 'plan.action must be approved | rejected' }, 400);
        }
        resumeData = {
          action: plan.action,
          ...(typeof plan.feedback === 'string' && plan.feedback
            ? { feedback: plan.feedback }
            : {}),
        };
      } else if (typeof answer === 'string' || Array.isArray(answer)) {
        resumeData = answer;
      } else {
        return c.json({ error: 'answer must be a string or string[], or plan an object' }, 400);
      }
      // A question asked in a work thread is answered on that thread's Session.
      const target = await sessionForThread(deps, resourceIdOf(c), body.threadId);
      if (!target) return c.json({ error: 'thread not found' }, 404);
      const { session } = target;
      return sessionEventStream({
        session,
        signal: c.req.raw.signal,
        // A resumed run can stop at an approval too: its card gets the same decoration.
        decorate: approvalDecorator(deps, deps.getAgentController, resourceIdOf(c)),
        // The resumed run can park at an approval and carry on once it is answered.
        untilRunEnds: true,
        run: () =>
          session.respondToToolSuspension({
            resumeData,
            ...(toolCallId ? { toolCallId } : {}),
            // The resumed run reads today's date in the user's zone too, and keeps the
            // connectors turned off for this chat off.
            requestContext: turnRequestContext({
              timeZone: timeZone.parse(body.timeZone),
              connectorsOff: readConnectorsOff(body.connectorsOff),
            }),
          }),
      });
    },
  }),

  // Stops the run going on a thread (the chat's Stop button). Closing the stream aborts it too,
  // but a proxy in between may not pass that on. A run that already ended is left alone.
  registerApiRoute('/agent-controller/abort', {
    method: 'POST',
    handler: async (c) => {
      const body = await c.req
        .json<{ threadId?: string }>()
        .catch(() => ({}) as { threadId?: string });
      const target = await sessionForThread(deps, resourceIdOf(c), body.threadId);
      if (!target) return c.json({ error: 'thread not found' }, 404);
      target.session.abort();
      return c.json({ ok: true });
    },
  }),

  // What a work thread waits on, for a skin opening it: whether its run is going, and the
  // approvals and questions it is parked on, as the same events the stream would have sent
  // (so the engine folds them like live ones). An ordinary thread waits on nothing here.
  registerApiRoute('/agent-controller/threads/:id/pending', {
    method: 'GET',
    handler: async (c) => {
      const threadId = c.req.param('id');
      const target = await sessionForThread(deps, resourceIdOf(c), threadId);
      if (!target) return c.json({ error: 'not found' }, 404);
      // `work` tells the browser which Session to drive: `me::work:<threadId>` or `me`.
      if (!target.work) return c.json({ work: false, running: false, events: [] });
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
      return c.json({ work: true, running: state.isRunning, events });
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

  // Agent Controller goals: the agent's native objective mechanism (flagship demo). Goals
  // are AGENT-DRIVEN — the chat agent calls its own `setGoal` tool when it recognizes a
  // standing objective (see agents/chat.ts), which iterates toward it: after each turn a
  // judge scores the objective and the run loops (up to maxRuns) until it passes, emitting
  // `goal_evaluation` events the web folds into a goal card. These read/clear routes back
  // the card (hydrate on reload + dismiss); they drive the SAME session as /agent-controller/stream
  // via `controller.getCurrentAgent` (the mode-backing agent with the controller's storage).

  // GET the current objective for the session's active thread ({ objective: record|null }).
  registerApiRoute('/agent-controller/goal', {
    method: 'GET',
    handler: async (c) => {
      const controller = await deps.getAgentController();
      const session = await deps.getSession(resourceIdOf(c));
      const threadId = session.thread.getId();
      if (!threadId) {
        return c.json({ objective: null });
      }
      const agent = controller.getCurrentAgent(session);
      const objective = await agent.getObjective({ threadId });
      return c.json({ objective: objective ?? null });
    },
  }),

  // Clear the objective for the active thread (the agent stops goal-driven looping).
  registerApiRoute('/agent-controller/goal', {
    method: 'DELETE',
    handler: async (c) => {
      const controller = await deps.getAgentController();
      const session = await deps.getSession(resourceIdOf(c));
      const threadId = session.thread.getId();
      if (threadId) {
        await controller.getCurrentAgent(session).clearObjective({ threadId });
      }
      return c.json({ ok: true });
    },
  }),

  // GET the current Observational-Memory record — the facts the Observer has distilled
  // across this resource's conversations. Lets the Memory panel show learned facts ON
  // LOAD (before the next run's `om_status` fills the live token windows), so a returning
  // user isn't met with an empty panel. Strips the `<thread id="…">` attribution wrappers
  // (present in resource scope) to plain text for display.
  registerApiRoute('/agent-controller/om', {
    method: 'GET',
    handler: async (c) => {
      const controller = await deps.getAgentController();
      const session = await deps.getSession(resourceIdOf(c));
      const record = await controller.getObservationalMemoryRecord(session);
      const observations =
        record?.activeObservations?.replace(/<\/?thread[^>]*>/g, '').trim() || null;
      return c.json({
        observations,
        generationCount: record?.generationCount ?? 0,
        lastObservedAt: record?.lastObservedAt ?? null,
      });
    },
  }),

  // List the recurring schedules the controller agent has set up (the Schedules
  // panel). Reads the native `mastra.schedules` service directly — the same
  // service the agent's start_schedule / stop_schedule tools write to — and
  // returns flat agent-schedule views. Read-only: creating/pausing is
  // AGENT-DRIVEN (the user asks the agent), so there's no mutate route here.
  // The Mastra instance comes off the Hono context (`CustomRouteVariables`) rather
  // than an import — importing it from index.ts would be circular.
  registerApiRoute('/agent-controller/schedules', {
    method: 'GET',
    handler: async (c) => {
      const rows = await c.get('mastra').schedules.list({ agentId: deps.agentId });
      const schedules = rows
        // biome-ignore lint/suspicious/noExplicitAny: AnySchedule union — agent schedules carry agentId
        .filter((s: any) => s?.agentId)
        // biome-ignore lint/suspicious/noExplicitAny: flat AgentSchedule view
        .map((s: any) => ({
          id: String(s.id),
          cron: String(s.cron ?? ''),
          prompt: String(s.prompt ?? ''),
          status: s.status === 'paused' ? 'paused' : 'active',
          nextFireAt: typeof s.nextFireAt === 'number' ? s.nextFireAt : 0,
          lastFireAt: typeof s.lastFireAt === 'number' ? s.lastFireAt : null,
          ...(s.name ? { name: String(s.name) } : {}),
        }))
        .sort((a, b) => a.nextFireAt - b.nextFireAt);
      return c.json({ schedules });
    },
  }),
];
