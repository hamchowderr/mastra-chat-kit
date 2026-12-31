'use client';

import { PanelRightIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AgentControllerChat, type ChatOptions } from '@/components/chat/agent-controller-chat';
import { AgentControllerSidebar } from '@/components/chat/agent-controller-sidebar';
import { ChatFrame, framePanel } from '@/components/chat/chat-frame';
import {
  WORKBENCH_TABS,
  WorkbenchPanel,
  type WorkbenchTab,
} from '@/components/chat/workbench-panel';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  type AgentControllerToolEnd,
  useAgentControllerChat,
} from '@/lib/agent-controller/use-agent-controller-chat';

export type ChatSwitcherProps = ChatOptions & {
  /**
   * Classes for the shell's root. It fills the whole screen (`h-dvh`) by default; inside
   * a host layout, pass the height it should take instead, e.g. `h-full`.
   */
  className?: string;
  /** Which workbench tabs to show. `[]` removes the workbench and its toggle. */
  workbenchTabs?: readonly WorkbenchTab[];
  /** Called when the agent finishes a tool call (e.g. refresh the host page after a write). */
  onToolEnd?: (tool: AgentControllerToolEnd) => void;
  /**
   * Start with the conversation rail collapsed (from md up; below md the list is always
   * a sheet that starts closed). The floating toggle brings it back. Default `false`.
   */
  defaultSidebarCollapsed?: boolean;
  /** Where the sidebar's Knowledge link goes, in an app that has the knowledge map's page. */
  knowledgeHref?: string;
};

/**
 * The app shell — sidebar │ chat │ workbench, no top header bar so the chat runs
 * edge to edge. The sidebar-collapse control lives at the top of the sidebar (and
 * floats top-left when the sidebar is collapsed, so it's always reachable); the
 * workbench toggle floats in the chat's empty top-right gutter.
 *
 * One controller session (an `AgentController` with a real Workspace: filesystem +
 * shell sandbox + browser) backs all three panes, so history, transcript, and the
 * workbench's Files/Terminal/Browser reflect the same run.
 */
export function ChatSwitcher({
  className,
  workbenchTabs = WORKBENCH_TABS,
  onToolEnd,
  defaultSidebarCollapsed = false,
  knowledgeHref,
  ...options
}: ChatSwitcherProps = {}) {
  // Workbench starts CLOSED so the default view is a clean chat, not an IDE.
  const [rightCollapsed, setRightCollapsed] = useState(true);
  const isMobile = useIsMobile();
  const controller = useAgentControllerChat({ onToolEnd });

  // New chat: clear the transcript, then focus the composer so it's obviously
  // responsive — from an already-empty chat there'd otherwise be no visible change.
  const handleNew = () => {
    controller.reset();
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLTextAreaElement>('textarea[data-slot="input-group-control"]')
        ?.focus();
    });
  };
  // A `#thread=<id>` link (the agent monitor's Open) opens that thread once on load.
  const openThreadRef = useRef(controller.openThread);
  openThreadRef.current = controller.openThread;
  useEffect(() => {
    const match = window.location.hash.match(/^#thread=(.+)$/);
    if (!match?.[1]) return;
    try {
      void openThreadRef.current(decodeURIComponent(match[1]));
    } catch {
      /* a malformed link opens nothing */
    }
  }, []);
  const workbenchOpen = !rightCollapsed && workbenchTabs.length > 0;

  return (
    <ChatFrame
      className={className}
      defaultCollapsed={defaultSidebarCollapsed}
      list={({ close, ...list }) => (
        <AgentControllerSidebar
          {...list}
          activeThreadId={controller.activeThreadId}
          onSelect={(threadId) => {
            close();
            controller.openThread(threadId);
          }}
          onNew={() => {
            close();
            handleNew();
          }}
          refreshSignal={controller.refreshSignal}
          agentsHref="/monitor"
          knowledgeHref={knowledgeHref}
        />
      )}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div className={framePanel}>
          <AgentControllerChat controller={controller} options={options} />
        </div>

        {/* Only when the panel is CLOSED does the toggle float in the chat's empty
            top-right gutter — open, it would overlap the panel, so the collapse
            control lives in the panel's own header instead. */}
        {rightCollapsed && workbenchTabs.length > 0 && (
          <button
            type="button"
            aria-label="Show workbench"
            onClick={() => setRightCollapsed(false)}
            className="absolute top-2.5 right-2.5 z-20 flex size-8 items-center max-md:size-11 justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground active:scale-[0.96]"
          >
            <PanelRightIcon className="size-4" />
          </button>
        )}

        {workbenchOpen && !isMobile && (
          <WorkbenchPanel
            controller={controller}
            tabs={workbenchTabs}
            onCollapse={() => setRightCollapsed(true)}
          />
        )}
      </div>

      {/* Phones: the workbench opens over the chat as a sheet, full width. */}
      {isMobile && (
        <Sheet open={workbenchOpen} onOpenChange={(open) => setRightCollapsed(!open)}>
          <SheetContent
            side="right"
            showCloseButton={false}
            aria-describedby={undefined}
            className="w-full gap-0 border-l-0 bg-sidebar p-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:max-w-[26rem]"
          >
            <SheetTitle className="sr-only">Workbench</SheetTitle>
            <WorkbenchPanel
              controller={controller}
              tabs={workbenchTabs}
              onCollapse={() => setRightCollapsed(true)}
              className="min-h-0 w-full flex-1"
            />
          </SheetContent>
        </Sheet>
      )}
    </ChatFrame>
  );
}
