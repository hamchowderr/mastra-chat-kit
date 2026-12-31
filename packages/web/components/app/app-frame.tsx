'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { AgentControllerSidebar } from '@/components/chat/agent-controller-sidebar';
import { ChatFrame, framePanel } from '@/components/chat/chat-frame';
import { cn } from '@/lib/utils';

/** A page of the app in the chat's own frame: the same side list, and the page as its panel. */
export function AppFrame({
  current,
  children,
}: {
  current: 'agents' | 'knowledge';
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <>
      <a
        href="#panel"
        className="sr-only z-50 rounded-lg bg-foreground px-4 py-2 font-medium text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip the side list
      </a>
      <ChatFrame
        list={({ close, ...list }) => (
          <AgentControllerSidebar
            {...list}
            activeThreadId={null}
            onSelect={(id) => router.push(`/#thread=${encodeURIComponent(id)}`)}
            onNew={() => router.push('/')}
            refreshSignal={0}
            agentsHref="/monitor"
            knowledgeHref="/knowledge"
            current={current}
          />
        )}
      >
        <div
          id="panel"
          tabIndex={-1}
          className={cn(
            framePanel,
            'flex-col overflow-y-auto outline-none md:group-data-[list=hidden]/frame:pl-10',
          )}
        >
          {children}
        </div>
      </ChatFrame>
    </>
  );
}

/** The page's name. The side list marks the open page, so it shows only without the list. */
export function PageName({ children }: { children: string }) {
  return (
    <h1 className="font-semibold text-[22px] leading-tight tracking-tight max-md:pl-9 md:group-data-[list=shown]/frame:sr-only">
      {children}
    </h1>
  );
}
