import { forward } from '@/lib/mastra-proxy';

// Same-origin proxy → the server's approval-info route: an approval card's tool category
// ("Always allow") and the host's preview, which Mastra's built-in stream doesn't carry.
export async function POST(req: Request) {
  return forward(req, '/agent-controller/approval-info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: await req.text(),
  });
}
