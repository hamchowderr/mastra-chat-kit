import { forward } from '@/lib/mastra-proxy';

// GET /api/agent-controller/knowledge/pages/:id → one page's text, notes, links, changes and opens.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return forward(req, `/agent-controller/knowledge/pages/${encodeURIComponent(id)}`);
}
