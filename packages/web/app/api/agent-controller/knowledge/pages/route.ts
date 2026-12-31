import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/pages?topic= or ?agent=, with offset and limit → some pages
// of a large map, as far as the signed-in user may read them, the most read first.
export async function GET(req: Request) {
  return forward(req, `/agent-controller/knowledge/pages${new URL(req.url).search}`);
}
