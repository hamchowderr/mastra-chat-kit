// Runs once when the web server starts.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { configureChatKitProxy } = await import('@/lib/mastra-proxy');
  // The sample agent (packages/server agents/assistant.ts), behind the server's guard.
  configureChatKitProxy({ agents: ['assistant'] });
}
