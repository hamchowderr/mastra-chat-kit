import { forwardController } from '@/lib/controller-proxy';

// Same-origin proxy → Mastra's built-in AgentController routes, for @mastra/client-js.
// No Mastra import here, so nothing heavy enters the Next webpack graph.
type Ctx = { params: Promise<{ path: string[] }> };

const handle = async (req: Request, { params }: Ctx) => forwardController(req, (await params).path);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
