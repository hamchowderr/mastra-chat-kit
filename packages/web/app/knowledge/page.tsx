import { AppFrame } from '@/components/app/app-frame';
import { KnowledgeMap } from '@/components/knowledge/knowledge-map';

export const metadata = { title: 'Knowledge' };

export default function KnowledgePage() {
  return (
    <main className="flex flex-1 flex-col">
      <AppFrame current="knowledge">
        <KnowledgeMap />
      </AppFrame>
    </main>
  );
}
