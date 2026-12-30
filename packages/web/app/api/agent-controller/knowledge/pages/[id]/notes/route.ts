import { forward } from '@/lib/mastra-proxy';

// POST /api/agent-controller/knowledge/pages/:id/notes { text } → add a note to the page.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return forward(req, `/agent-controller/knowledge/pages/${encodeURIComponent(id)}/notes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
}
