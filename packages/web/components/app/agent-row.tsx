'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { tintClass } from '@/components/knowledge/tint';
import { AgentAvatar } from '@/components/monitor/agent-avatar';
import { useAgentLook } from '@/components/monitor/agent-face';
import type { Ring, StoryAgent } from '@/lib/agent-controller/agent-stories';
import { STATUS_LABEL } from '@/lib/agent-controller/use-agent-monitor';
import { cn } from '@/lib/utils';

const RINGS: Record<Ring, { className: string; width: number }> = {
  waiting: { className: 'text-[#ffc400]', width: 5 },
  failed: { className: 'text-[#d92d20] dark:text-[#ff5a4d]', width: 5 },
  working: { className: 'text-(--tint)', width: 4 },
  new: { className: 'text-(--tint)', width: 4 },
  none: { className: 'text-zinc-300 dark:text-zinc-700', width: 2 },
};

type FaceProps = Pick<StoryAgent, 'id' | 'name' | 'ring' | 'status' | 'tool'> & {
  open: boolean;
  /** The one face the Tab key stops at; the arrow keys go to the others. */
  tab: boolean;
  still: boolean;
  onOpen: (id: string, face: HTMLElement) => void;
};

/** One agent: its face in a ring that says its state, and its whole name. */
const Face = memo(({ id, name, ring, status, tool, open, tab, still, onOpen }: FaceProps) => {
  const tint = tintClass(useAgentLook(id).color);
  const { className, width } = RINGS[ring];
  return (
    <li className="flex-none">
      <button
        type="button"
        data-agent-id={id}
        data-ring={ring}
        aria-label={`${name}, ${STATUS_LABEL[status]}${ring === 'new' ? ', not opened yet' : ''}`}
        aria-current={open ? 'true' : undefined}
        tabIndex={tab ? 0 : -1}
        onClick={(e) => onOpen(id, e.currentTarget)}
        className={cn(
          'group/face relative grid w-[88px] content-start justify-items-center gap-1.5 rounded-2xl px-0.5 pt-1 pb-1.5 text-center font-medium text-[13px] leading-tight focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 md:w-[108px] md:text-sm',
          open
            ? 'font-semibold text-foreground'
            : 'text-zinc-600 hover:text-foreground dark:text-zinc-300',
        )}
      >
        <span
          aria-hidden
          className={cn(
            'relative grid size-[72px] place-items-center [@media(max-height:620px)]:size-14 transition-transform group-hover/face:scale-[1.04] motion-reduce:transition-none md:size-[84px]',
            tint,
          )}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 84 84"
            className={cn(
              'absolute inset-0 size-full fill-none stroke-current',
              className,
              ring === 'working' && !still && 'animate-[spin_9s_linear_infinite]',
              'motion-reduce:animate-none',
            )}
          >
            <circle
              cx={42}
              cy={42}
              r={39}
              strokeWidth={width}
              {...(ring === 'working' ? { strokeDasharray: '26 7', strokeLinecap: 'round' } : {})}
            />
          </svg>
          <AgentAvatar
            status={status}
            agentId={id}
            {...(tool ? { tool } : {})}
            size={58}
            still={still}
            full
            // The ring around it turns already.
            className="max-md:size-[50px]! [@media(max-height:620px)]:size-10! [&_.aa-line]:hidden"
          />
        </span>
        <span className="max-w-full break-words">{name}</span>
      </button>
    </li>
  );
});
Face.displayName = 'Face';

/** Every agent in one row that scrolls sideways, with the open one marked. */
export function AgentRow({
  agents,
  openId,
  still,
  onOpen,
}: {
  agents: StoryAgent[];
  openId: string | undefined;
  still: boolean;
  onOpen: (id: string, face: HTMLElement) => void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  /** The face the arrow keys went to, until another one is opened. */
  const [at, setAt] = useState<string>();
  const order = agents.map((a) => a.id).join('\n');
  const faceOf = useCallback(
    (id: string | undefined) =>
      [...(row.current?.querySelectorAll<HTMLElement>('[data-agent-id]') ?? [])].find(
        (el) => el.dataset.agentId === id,
      ),
    [],
  );

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((was) => (was.left === left && was.right === right ? was : { left, right }));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list has another width
  useEffect(() => {
    measure();
    if (!row.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(row.current);
    return () => watch.disconnect();
  }, [measure, order]);

  // The open agent stays in view. Only the row scrolls: scrollIntoView would move the page too.
  useEffect(() => {
    const el = row.current;
    const face = faceOf(openId);
    if (!el || !face) return;
    const { left, right } = face.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (left < box.left + 60 || right > box.right - 60) {
      el.scrollBy?.({ left: (left + right) / 2 - (box.left + box.right) / 2 });
    }
    setAt(undefined);
  }, [openId, faceOf]);

  // An agent that moves to the front can take the keyboard focus out of the row: put it back.
  const focused = useRef<string>(undefined);
  useEffect(() => {
    const on = (e: Event) => {
      const face = e.target instanceof Element ? e.target.closest('[data-agent-id]') : null;
      focused.current = (face as HTMLElement | null)?.dataset.agentId;
    };
    document.addEventListener('focusin', on);
    document.addEventListener('pointerdown', on);
    return () => {
      document.removeEventListener('focusin', on);
      document.removeEventListener('pointerdown', on);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after each change of the order
  useLayoutEffect(() => {
    if (focused.current && document.activeElement === document.body) {
      faceOf(focused.current)?.focus({ preventScroll: true });
    }
  }, [order, faceOf]);

  const tab = [at, openId].find((id) => agents.some((a) => a.id === id)) ?? agents[0]?.id;
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const here = agents.findIndex((a) => a.id === tab);
    const to = { ArrowLeft: here - 1, ArrowRight: here + 1, Home: 0, End: agents.length - 1 }[
      e.key
    ];
    if (to === undefined) return;
    // Handled here, so the story does not turn as well.
    e.preventDefault();
    const next = agents[to];
    if (!next) return;
    setAt(next.id);
    const face = faceOf(next.id);
    face?.focus();
  };

  const scroll = (by: number) =>
    row.current?.scrollBy({ left: by * row.current.clientWidth * 0.8 });
  const arrow =
    'absolute top-6 z-10 grid size-11 place-items-center rounded-full bg-card shadow-[0_0_0_1px_var(--border),0_6px_20px_-8px_#0006] hover:bg-muted';
  return (
    <div className="relative flex-none">
      <ul
        ref={row}
        aria-label="Agents"
        onScroll={measure}
        onKeyDown={onKeyDown}
        className={cn(
          'flex gap-0.5 overflow-x-auto overscroll-x-contain scroll-smooth px-0.5 py-1 [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden',
          '[mask-image:linear-gradient(90deg,#0000,#000_var(--l),#000_calc(100%-var(--r)),#0000)]',
          more.left ? '[--l:60px]' : '[--l:0px]',
          more.right ? '[--r:60px]' : '[--r:0px]',
        )}
      >
        {agents.map(({ id, name, ring, status, tool }) => (
          <Face
            key={id}
            id={id}
            name={name}
            ring={ring}
            status={status}
            {...(tool ? { tool } : {})}
            open={id === openId}
            tab={id === tab}
            still={still}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {/* For the mouse: a keyboard has the arrow keys, and a finger moves the row itself. */}
      {more.left && (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          data-scroll="left"
          onClick={() => scroll(-1)}
          className={cn(arrow, '-left-1.5 max-md:hidden')}
        >
          <ChevronLeftIcon className="size-4" />
        </button>
      )}
      {more.right && (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          data-scroll="right"
          onClick={() => scroll(1)}
          className={cn(arrow, '-right-1.5 max-md:hidden')}
        >
          <ChevronRightIcon className="size-4" />
        </button>
      )}
    </div>
  );
}
