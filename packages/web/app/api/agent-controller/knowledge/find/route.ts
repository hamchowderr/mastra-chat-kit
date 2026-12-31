import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/find?q= → the pages of the map with those words, and the
// ones only near in meaning.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get('q') ?? '';
  return forward(req, `/agent-controller/knowledge/find?q=${encodeURIComponent(q)}`);
}
