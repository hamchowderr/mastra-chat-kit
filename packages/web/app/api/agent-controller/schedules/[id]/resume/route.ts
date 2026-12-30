import { forward } from '@/lib/mastra-proxy';

// POST /api/agent-controller/schedules/:id/resume → resume one of the user's paused schedules
// (the agent monitor's Resume button; server routes/controller.ts, Mastra schedules.resume).
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return forward(req, `/agent-controller/schedules/${encodeURIComponent(id)}/resume`, {
    method: 'POST',
  });
}
