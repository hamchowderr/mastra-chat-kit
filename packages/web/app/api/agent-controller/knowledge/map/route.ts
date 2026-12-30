import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/map → every page, topic and link the signed-in user may read.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/knowledge/map');
}
