# One plain agent, without the AgentController

The kit's chat runs on Mastra's `AgentController`. A project with one agent can skip it and
let the browser talk to the agent over Mastra's own agent routes. This is the server half:
a sample agent, the guard in front of the routes, and the proxy that signs them. There is
no screen for it yet.

| File | What it is |
|---|---|
| `packages/server/src/mastra/agents/assistant.ts` | The sample agent: memory, a few tools, the question tool, one helper agent |
| `packages/server/src/mastra/tools/notes.ts` | Its tools. `save_note` and `delete_note` wait for the user |
| `packages/server/src/mastra/routes/agent-guard.ts` | Which agents, routes and fields a browser may use |
| `packages/web/lib/controller-proxy.ts` | Forwards the routes for the signed-in user |

## Use your own agent

1. Register it: `new Mastra({ agents: { support: supportAgent } })`.
2. List it in the guard, in `server.middleware`: `agentIds: new Set(['support'])`.
3. List it in the website's `instrumentation.ts`:
   `configureChatKitProxy({ agents: ['support'] })`. Do this only with the guard in place.
4. Put `requireApproval: true` on every tool that needs a yes.

Put the approval on the **tool**. An agent's `defaultOptions.requireToolApproval` can be
switched off by the request; the tool's own rule can't.

`requireApproval` covers calls the agent makes. `POST /api/tools/:id/execute` and
`POST /api/agents/:id/tools/:id/execute` run a tool without asking, so the guard refuses
both to signed-in users.

## What a browser may send

All routes are under `/api/mastra/agents/<id>/` on the website. `resourceId` is `me`; the
proxy puts in the signed-in user.

| Route | For | Fields |
|---|---|---|
| `POST send-message`, `queue-message` | A message now, or after the current turn | `message`, `ifIdle.streamOptions.model`, `ifIdle.streamOptions.requestContext` |
| `POST threads/subscribe` | The conversation's live stream | `withInitialHistory`, `withRunStatus` |
| `POST threads/abort` | Stop | `clearPendingSignals`, `expectedRunId` |
| `POST send-tool-approval` | Approve, decline, or answer a question | `toolCallId`, `approved`, `resumeData`, `streamOptions` |
| `GET suspended-runs` | What still waits, after a reload | `page`, `perPage` |

Each also takes `resourceId` and `threadId`. Any other field, route or agent is refused. To
allow another option, add it to the schema in `agent-guard.ts`. Models, attachments and the
request context have the same limits as the main chat.

- **Decline with a reason:** `approved: false, resumeData: { reason: '…' }`.
- **Answer a question:** `approved: true, resumeData: 'Staging'`, or a list of labels when
  several can be picked.
- **A helper agent's approval** arrives in the same conversation. Answer with the
  `toolCallId` of the `tool-call-approval` chunk; `delegatedToolCallId` is the helper's own.

## Who the guard applies to

- **With `MASTRA_JWT_SECRET`:** every token that names a user (`sub`), which the website's
  always does. A token without `sub` is an operator's (Studio) and keeps every route.
- **Without it:** the requests the website forwards. The server itself is open to anyone who
  can reach it, so set the secret on anything but your own machine.

Mastra checks that a conversation belongs to the user. A helper agent's run has a resource
id of its own, so a tool that needs the user reads it with `runUser(ctx)`
(`lib/run-user.ts`), not from `ctx.agent.resourceId`.
