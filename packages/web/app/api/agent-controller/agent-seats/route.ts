import { forward } from '@/lib/mastra-proxy';

// Same-origin proxy → each agent's seat, which picks its shape and color.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/agent-seats');
}
