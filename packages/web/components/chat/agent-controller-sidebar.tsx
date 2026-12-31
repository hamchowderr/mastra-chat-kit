'use client';

import {
  ActivityIcon,
  ArchiveIcon,
  ArchiveRestoreIcon,
  BookOpenIcon,
  MoreHorizontalIcon,
  PanelLeftIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  UsersIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AgentFace } from '@/components/monitor/agent-face';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { type Specialist, useSpecialists } from '@/lib/agent-controller/specialists';
import { type SearchHit, type ThreadItem, useThreads } from '@/lib/agent-controller/use-threads';
import { cn } from '@/lib/utils';
import { NewGroupDialog } from './new-group';

/** Who a chat is with: the name on its tag, and the agents whose faces go in front of it. */
type ChatPartner = { name: string; agentIds: string[] };

/** The faces a group's tag has room for beside the title. */
const TAG_FACES = 3;

function chatPartner(
  thread: ThreadItem,
  specialists: readonly Specialist[],
): ChatPartner | undefined {
  if (thread.group) {
    const ids = (thread.members ?? []).map((m) => m.id);
    return { name: 'Group', agentIds: ids.slice(0, TAG_FACES) };
  }
  const one = specialists.find((p) => p.modeId === thread.modeId);
  return one && { name: one.name, agentIds: [one.id] };
}

const DAY = 86_400_000;
const GROUP_ORDER = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older'] as const;

function groupOf(ts: number, todayStart: number): (typeof GROUP_ORDER)[number] {
  if (ts >= todayStart) return 'Today';
  if (ts >= todayStart - DAY) return 'Yesterday';
  if (ts >= todayStart - 7 * DAY) return 'Previous 7 days';
  if (ts >= todayStart - 30 * DAY) return 'Previous 30 days';
  return 'Older';
}

/**
 * Agent Controller conversation history — the conversation-history left rail wired to the
 * controller's persisted threads (`/api/agent-controller/threads*`). New-chat, debounced
 * title/first-message search, date-grouped list, per-chat rename / archive+undo /
 * delete, and a collapsible Archived section. The shell (`ChatSwitcher`) owns the
 * active thread; `refreshSignal` bumps when a turn finishes so a new thread (and
 * its title) shows up.
 */
export function AgentControllerSidebar({
  activeThreadId,
  onSelect,
  onNew,
  refreshSignal,
  collapsed,
  onToggleCollapse,
  fill = false,
  agentsHref,
  knowledgeHref,
  current,
}: {
  activeThreadId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  refreshSignal: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Fill the container's width (in a phone's sheet) instead of the fixed rail width. */
  fill?: boolean;
  /** Where the agent monitor page is, shown as an "Agents" row; left out, no row. */
  agentsHref?: string;
  /** The knowledge map's page; without it there is no link. */
  knowledgeHref?: string | undefined;
  /** The page that is open, when it isn't a chat. */
  current?: 'agents' | 'knowledge';
}) {
  const [showArchived, setShowArchived] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ThreadItem | null>(null);
  // Chats with a specialist directly are tagged with its name.
  const specialists = useSpecialists();
  const [groupOpen, setGroupOpen] = useState(false);
  // The Search row turns into the search box; it closes again when left empty.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);

  // All thread data + mutations live in the engine so a second skin inherits them
  // (bd h27). This component owns only presentation — including the toasts below,
  // which is why the hook returns a boolean instead of notifying by itself.
  const {
    active,
    archived,
    search,
    setSearch,
    isSearching,
    debouncedSearch,
    searchHits,
    searching,
    archive,
    rename,
    remove,
    refresh,
  } = useThreads({ refreshSignal });

  // Active chats grouped by last-activity day, in fixed order.
  const groups = useMemo(() => {
    const todayStart = new Date().setHours(0, 0, 0, 0);
    const buckets = new Map<string, ThreadItem[]>();
    for (const t of active) {
      const label = groupOf(+new Date(t.updatedAt ?? t.createdAt ?? todayStart), todayStart);
      const arr = buckets.get(label) ?? [];
      arr.push(t);
      buckets.set(label, arr);
    }
    return GROUP_ORDER.map((label) => ({ label, items: buckets.get(label) ?? [] })).filter(
      (g) => g.items.length > 0,
    );
  }, [active]);

  const handleArchive = async (t: ThreadItem, nextArchived: boolean) => {
    const ok = await archive(t, nextArchived);
    if (!ok) {
      toast.error(nextArchived ? 'Failed to archive' : 'Failed to restore');
      return;
    }
    if (nextArchived) {
      toast.success('Conversation archived', {
        action: { label: 'Undo', onClick: () => handleArchive(t, false) },
      });
    } else {
      toast.success('Conversation restored');
    }
  };

  const handleRename = async (t: ThreadItem, title: string) => {
    const next = title.trim();
    if (!next || next === t.title) {
      return;
    }
    if (await rename(t, next)) {
      toast.success('Conversation renamed');
    } else {
      toast.error('Failed to rename');
    }
  };

  const handleDelete = async (t: ThreadItem) => {
    setPendingDelete(null);
    if (await remove(t)) {
      toast.success('Conversation deleted');
      if (t.id === activeThreadId) onNew();
    } else {
      toast.error('Failed to delete');
    }
  };

  return (
    <aside
      className={cn(
        'shrink-0 overflow-hidden bg-sidebar transition-[width] duration-200 ease-out',
        // Flush to the window edge — the sidebar is the recessed frame; the chat floats
        // inset as the rounded panel (see ChatSwitcher). No border: the inset chat's gap
        // (which reveals this sidebar tone) is what separates them.
        fill ? 'w-full' : collapsed ? 'w-0' : 'w-72',
      )}
    >
      <div className={cn('flex h-full flex-col', fill ? 'w-full' : 'w-72')}>
        {/* Top bar: sidebar-collapse control (aligns with the floating one shown
            when collapsed, so it looks like it stays put). */}
        <div className="flex h-11 items-center px-2">
          <button
            type="button"
            aria-label="Hide conversations"
            onClick={onToggleCollapse}
            className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-sidebar-accent max-md:size-11 hover:text-foreground active:scale-[0.96]"
          >
            <PanelLeftIcon className="size-4" />
          </button>
        </div>

        {/* Actions: one icon row each, like a menu. Search opens in place. */}
        <nav aria-label="Chat actions" className="flex flex-col gap-0.5 px-2 pb-3">
          <NavRow
            icon={PlusIcon}
            label="New chat"
            onClick={() => {
              setSearch('');
              setSearchOpen(false);
              onNew();
            }}
          />
          {searchOpen || search ? (
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={searchInput}
                aria-label="Search conversations"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onBlur={() => !search && setSearchOpen(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearch('');
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search chats…"
                className="h-9 w-full rounded-lg border border-border bg-background pr-8 pl-9 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-ring"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                  }}
                  className="-translate-y-1/2 absolute top-1/2 right-1 flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[scale,color] hover:text-foreground active:scale-[0.96]"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>
          ) : (
            <NavRow icon={SearchIcon} label="Search chats" onClick={() => setSearchOpen(true)} />
          )}
          {specialists.length >= 2 ? (
            <NavRow icon={UsersIcon} label="New group" onClick={() => setGroupOpen(true)} />
          ) : null}
          {agentsHref ? (
            <NavRow
              icon={ActivityIcon}
              label="Agents"
              href={agentsHref}
              current={current === 'agents'}
            />
          ) : null}
          {knowledgeHref ? (
            <NavRow
              icon={BookOpenIcon}
              label="Knowledge"
              href={knowledgeHref}
              current={current === 'knowledge'}
            />
          ) : null}
        </nav>

        {/* List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {isSearching ? (
            <Section label={searching ? 'Searching…' : 'Results'}>
              {searchHits.length === 0 && !searching ? (
                <Empty>No matches for “{debouncedSearch}”</Empty>
              ) : (
                searchHits.map((h) => (
                  <SearchRow
                    key={h.id}
                    hit={h}
                    isActive={h.id === activeThreadId}
                    onClick={() => {
                      onSelect(h.id);
                      setSearch('');
                    }}
                  />
                ))
              )}
            </Section>
          ) : (
            <>
              {active.length === 0 && (
                <Empty>Your conversations will appear here once you start chatting.</Empty>
              )}
              {groups.map((g) => (
                <Section key={g.label} label={g.label}>
                  {g.items.map((t) => (
                    <ChatRow
                      key={t.id}
                      thread={t}
                      isActive={t.id === activeThreadId}
                      onClick={() => onSelect(t.id)}
                      onArchive={() => handleArchive(t, true)}
                      onRename={(title) => handleRename(t, title)}
                      partner={chatPartner(t, specialists)}
                      onDelete={() => setPendingDelete(t)}
                    />
                  ))}
                </Section>
              ))}

              {archived.length > 0 && (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={() => setShowArchived((v) => !v)}
                    className="flex h-9 w-full items-center gap-2 rounded-md px-2 font-medium text-muted-foreground text-xs uppercase tracking-wide transition-colors hover:text-foreground"
                  >
                    <ArchiveIcon className="size-3.5" />
                    {showArchived ? 'Hide archived' : `Archived (${archived.length})`}
                  </button>
                  {showArchived &&
                    archived.map((t) => (
                      <ChatRow
                        key={t.id}
                        thread={t}
                        isActive={t.id === activeThreadId}
                        onClick={() => onSelect(t.id)}
                        onArchive={() => handleArchive(t, false)}
                        onRename={(title) => handleRename(t, title)}
                        partner={chatPartner(t, specialists)}
                        onDelete={() => setPendingDelete(t)}
                        archivedRow
                      />
                    ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <NewGroupDialog
        open={groupOpen}
        onOpenChange={setGroupOpen}
        specialists={specialists}
        onStarted={(threadId) => {
          setSearch('');
          void refresh();
          onSelect(threadId);
        }}
      />

      {/* Delete confirmation */}
      <Dialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this conversation?</DialogTitle>
            <DialogDescription>
              This permanently deletes “{pendingDelete?.title}” and its messages. This can’t be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="h-9 rounded-lg border border-border px-4 font-medium text-sm transition-[scale] active:scale-[0.96]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => pendingDelete && handleDelete(pendingDelete)}
              className="h-9 rounded-lg bg-destructive px-4 font-medium text-destructive-foreground text-sm transition-[scale] active:scale-[0.96]"
            >
              Delete
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

/** One row of the sidebar's action list: an icon and a label, a button or a link. */
function NavRow({
  icon: Icon,
  label,
  onClick,
  href,
  current = false,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  onClick?: () => void;
  href?: string;
  current?: boolean;
}) {
  const className =
    'flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-sm text-sidebar-foreground transition-[scale,background-color] hover:bg-sidebar-accent active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-ring max-md:h-11';
  const body = (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      {label}
    </>
  );
  return href ? (
    <a
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(className, current && 'bg-sidebar-accent font-medium')}
    >
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {body}
    </button>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <div className="px-2 py-1 font-medium text-[10px] text-muted-foreground uppercase tracking-[0.12em]">
        {label}
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-pretty px-2 py-2 text-muted-foreground text-xs">{children}</div>;
}

function ChatRow({
  thread,
  isActive,
  onClick,
  onArchive,
  onRename,
  onDelete,
  archivedRow,
  partner,
}: {
  thread: ThreadItem;
  /** Who this chat is with, when not the main chat: a specialist, or a group. */
  partner?: ChatPartner | undefined;
  isActive: boolean;
  onClick: () => void;
  onArchive: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  archivedRow?: boolean;
}) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(thread.title);
  const inputRef = useRef<HTMLInputElement>(null);

  const startRename = () => {
    setDraft(thread.title);
    setRenaming(true);
  };
  const commit = () => {
    setRenaming(false);
    onRename(draft);
  };

  // Focus + select-all ONCE when rename mode opens — not on every keystroke. (A ref
  // callback re-runs each render, which re-selected the text after every letter, so
  // typing replaced the whole selection. This effect keys off `renaming` only.)
  useEffect(() => {
    if (renaming) {
      const el = inputRef.current;
      el?.focus();
      el?.select();
    }
  }, [renaming]);

  if (renaming) {
    return (
      <div className="flex items-center rounded-lg bg-accent/60 px-2">
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
            } else if (e.key === 'Escape') {
              setRenaming(false);
            }
          }}
          className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'group flex items-center rounded-lg pr-1 transition-colors',
        isActive ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        onDoubleClick={startRename}
        className="flex h-10 min-w-0 flex-1 items-center px-2 text-left text-sm"
      >
        <span className="truncate">{thread.title}</span>
        {partner && (
          <span className="ml-2 flex shrink-0 items-center gap-1 rounded-full border bg-card py-0.5 pr-2 pl-1 text-xs text-zinc-700 dark:text-zinc-300">
            {partner.agentIds.map((id) => (
              <AgentFace key={id} agentId={id} className="size-4" />
            ))}
            <span>{partner.name}</span>
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Conversation actions"
            onClick={(e) => e.stopPropagation()}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[scale,opacity,color] hover:text-foreground focus-visible:opacity-100 active:scale-[0.96] group-hover:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontalIcon className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuItem onClick={startRename}>
            <PencilIcon className="size-4" />
            Rename
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onArchive}>
            {archivedRow ? (
              <>
                <ArchiveRestoreIcon className="size-4" />
                Restore
              </>
            ) : (
              <>
                <ArchiveIcon className="size-4" />
                Archive
              </>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2Icon className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function SearchRow({
  hit,
  isActive,
  onClick,
}: {
  hit: SearchHit;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-10 w-full flex-col items-start gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors',
        isActive ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
      )}
    >
      <span className="w-full truncate text-sm">{hit.title}</span>
      {hit.snippet && (
        <span className="w-full truncate text-muted-foreground text-xs">{hit.snippet}</span>
      )}
    </button>
  );
}
