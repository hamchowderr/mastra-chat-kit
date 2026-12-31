import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/table with ?columns= (agent ids) or ?groups=, and the same
// ?topic= ?agent= … as /pages → how many pages of each topic every column has read.
export async function GET(req: Request) {
  return forward(req, `/agent-controller/knowledge/table${new URL(req.url).search}`);
}
