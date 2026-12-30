import { RequestContext } from '@mastra/core/request-context';
import { InMemoryStore } from '@mastra/core/storage';
import { SEND_AGENT_CONTROLLER_MESSAGE_ROUTE } from '@mastra/server/handlers/agent-controller';
import { createChatAgentController } from '../../src/mastra/lib/agent-controller';

/** What a browser sends to `POST .../sessions/:sessionId/messages`. */
export type MessageBody = {
  message: string;
  files?: { data: string; mediaType: string; filename?: string }[];
  requestContext?: Record<string, unknown>;
};

/**
 * One turn through Mastra's built-in send-message route (@mastra/server
 * `SEND_AGENT_CONTROLLER_MESSAGE_ROUTE`), on a real AgentController on AIMock: the route
 * the web engine posts to, after controller-guard.ts has checked the body. The body's
 * `requestContext` is merged as the server does (`mergeBodyRequestContext`: a key the
 * server set wins). Returns every event the session emitted, until the run ends.
 */
export async function sendThroughBuiltIn(resourceId: string, body: MessageBody) {
  const controller = createChatAgentController({
    storage: new InMemoryStore(),
    resourceId,
    browser: null,
  });
  await controller.init();
  const session = await controller.createSession({ resourceId });
  // biome-ignore lint/suspicious/noExplicitAny: AgentControllerEvent union is wide
  const events: any[] = [];
  try {
    const requestContext = new RequestContext();
    for (const [key, value] of Object.entries(body.requestContext ?? {})) {
      if (requestContext.get(key) === undefined) requestContext.set(key, value);
    }
    const done = new Promise<void>((resolve) => {
      const unsubscribe = session.subscribe((event) => {
        events.push(event);
        if (event.type === 'agent_end' || event.type === 'error') {
          unsubscribe();
          resolve();
        }
      });
    });
    const mastra = { getAgentController: () => controller };
    const ack = await SEND_AGENT_CONTROLLER_MESSAGE_ROUTE.handler({
      mastra,
      controllerId: 'chat',
      sessionId: resourceId,
      message: body.message,
      files: body.files,
      requestContext,
    } as never);
    await done;
    return { ack, events, text: JSON.stringify(events) };
  } finally {
    await controller.destroy();
  }
}
