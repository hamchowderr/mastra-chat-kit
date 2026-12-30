import { KnowledgeMap } from '@/components/knowledge/knowledge-map';

export const metadata = { title: 'Knowledge' };

export default function KnowledgePage() {
  return (
    <main className="flex flex-1 flex-col">
      <KnowledgeMap />
    </main>
  );
}
