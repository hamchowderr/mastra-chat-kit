import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/pages with ?topic= ?agent= ?with= ?group= ?groupsAfter= ?by= ?since= ?look=,
// order=latest, offset and limit → some pages of a large map, as far as the signed-in user may read them, the
// most read first, with the topics and agents of all that were asked for.
export async function GET(req: Request) {
  return forward(req, `/agent-controller/knowledge/pages${new URL(req.url).search}`);
}
