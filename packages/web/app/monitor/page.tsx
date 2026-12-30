import { AgentMonitor } from '@/components/monitor/agent-monitor';

export const metadata = { title: 'Agents' };

export default function MonitorPage() {
  return (
    <main className="flex flex-1 flex-col">
      <AgentMonitor />
    </main>
  );
}
