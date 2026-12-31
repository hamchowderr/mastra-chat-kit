import { AgentsPage } from '@/components/app/agents-page';
import { AppFrame } from '@/components/app/app-frame';

export const metadata = { title: 'Agents' };

export default function MonitorPage() {
  return (
    <main className="flex flex-1 flex-col">
      <AppFrame current="agents">
        <AgentsPage />
      </AppFrame>
    </main>
  );
}
