import { forward } from '@/lib/mastra-proxy';

type Context = { params: Promise<{ id: string }> };

const pathOf = async ({ params }: Context) =>
  `/agent-controller/knowledge/pages/${encodeURIComponent((await params).id)}`;

// GET /api/agent-controller/knowledge/pages/:id → one page's text, notes, links, changes and opens.
export async function GET(req: Request, context: Context) {
  return forward(req, await pathOf(context));
}

// PATCH { version, body } | { version, topicId } → change its text, or the topic it is under.
export async function PATCH(req: Request, context: Context) {
  return forward(req, await pathOf(context), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
}

// DELETE ?version= → delete the page.
export async function DELETE(req: Request, context: Context) {
  const version = new URL(req.url).searchParams.get('version') ?? '';
  return forward(req, `${await pathOf(context)}?version=${encodeURIComponent(version)}`, {
    method: 'DELETE',
  });
}
