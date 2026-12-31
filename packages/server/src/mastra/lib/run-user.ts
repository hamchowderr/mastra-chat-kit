/**
 * The user a run belongs to, for tools.
 *
 * A helper agent's run has a resource id of its own (`<user>-<helper>`), and Mastra leaves
 * its reserved resource id out of the helper's request context (core 1.91). Other keys are
 * passed on, so routes/agent-guard.ts puts the user under this one. A browser can't set
 * it: the guard refuses request-context fields it doesn't list.
 */
export const RUN_USER_KEY = 'chatKitUser';

type ToolContext = {
  requestContext?: { get(key: string): unknown } | undefined;
  agent?: { resourceId?: string | undefined } | undefined;
};

/** Falls back to the run's resource id, for a run started without the guard. */
export function runUser(ctx: ToolContext | undefined): string {
  const fromGuard = ctx?.requestContext?.get(RUN_USER_KEY);
  const user = typeof fromGuard === 'string' && fromGuard ? fromGuard : ctx?.agent?.resourceId;
  if (!user) throw new Error('This tool needs to know which user the run is for');
  return user;
}
