import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/feed → the signed-in user's knowledge map, live
// (Server-Sent Events). Closing the page closes this stream only.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/knowledge/feed', { stream: true });
}
