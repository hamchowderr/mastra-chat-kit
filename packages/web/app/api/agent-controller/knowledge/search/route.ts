import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/search?q= → the signed-in user's Knowledge search:
// the shared pages plus their own, keyword and semantic (Knowledge.searchPages).
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get('q') ?? '';
  return forward(req, `/agent-controller/knowledge/search?q=${encodeURIComponent(q)}`);
}
