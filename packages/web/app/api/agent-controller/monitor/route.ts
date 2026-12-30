import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/monitor → the signed-in user's agent status feed (Server-Sent
// Events). Closing the page closes this stream only; no run is stopped.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/monitor', { stream: true });
}
