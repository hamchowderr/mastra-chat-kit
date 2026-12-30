import { forward } from '@/lib/mastra-proxy';

// POST /api/agent-controller/threads/:id/branch → branch the conversation at a message
// (Mastra's shared-history branch); the user's Session moves to the branch.
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return forward(req, `/agent-controller/threads/${encodeURIComponent(id)}/branch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
}
