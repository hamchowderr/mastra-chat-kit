import { forward } from '@/lib/mastra-proxy';

// POST /api/agent-controller/threads/group → start a group thread the person set up
// (two to six specialists and a first message; server routes/threads.ts).
export async function POST(req: Request) {
  return forward(req, '/agent-controller/threads/group', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
}
