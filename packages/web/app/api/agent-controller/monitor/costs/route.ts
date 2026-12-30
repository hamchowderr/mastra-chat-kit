import { forward } from '@/lib/mastra-proxy';

// Same-origin proxy → what each of the user's threads has used so far (tokens and
// Mastra's estimated cost), for the agent monitor's rows.
export async function GET(req: Request) {
  return forward(req, '/agent-controller/monitor/costs');
}
