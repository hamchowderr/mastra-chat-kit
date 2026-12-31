import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/map → the topics and agents, counted, and
// for a small map every page and link the signed-in user may read.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/knowledge/map');
}
