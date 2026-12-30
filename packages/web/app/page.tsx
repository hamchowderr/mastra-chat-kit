import { ChatSwitcher } from '@/components/chat/chat-switcher';

export default function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <ChatSwitcher knowledgeHref="/knowledge" />
    </main>
  );
}
