'use client';

import {
  AppWindowIcon,
  BrainIcon,
  CalendarClockIcon,
  ClipboardListIcon,
  CloudSunIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  ListChecksIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  MessagesSquareIcon,
  MonitorIcon,
  SearchIcon,
  TargetIcon,
  TerminalIcon,
  UsersIcon,
  WrenchIcon,
} from 'lucide-react';
import { useState } from 'react';
import { logoUrl, type ToolIcon, toolMark } from '@/lib/agent-controller/tool-marks';
import { cn } from '@/lib/utils';

const ICONS: Record<ToolIcon, LucideIcon> = {
  globe: GlobeIcon,
  browser: AppWindowIcon,
  brain: BrainIcon,
  file: FileTextIcon,
  folder: FolderIcon,
  search: SearchIcon,
  terminal: TerminalIcon,
  screen: MonitorIcon,
  database: DatabaseIcon,
  image: ImageIcon,
  calendar: CalendarClockIcon,
  target: TargetIcon,
  helper: UsersIcon,
  question: MessageCircleQuestionIcon,
  checklist: ListChecksIcon,
  threads: MessagesSquareIcon,
  plan: ClipboardListIcon,
  weather: CloudSunIcon,
  wrench: WrenchIcon,
};

/**
 * The tool an agent is using, as a picture or its platform's logo, in color on a white
 * bubble so it is never mistaken for a status mark (bead mastra-chat-kit-0z6.4). An
 * unknown tool, or a logo that fails to load, shows the wrench.
 */
export function ToolMark({ tool, className }: { tool: string | undefined; className?: string }) {
  const mark = toolMark(tool);
  const [failed, setFailed] = useState(false);
  const Icon = mark.kind === 'icon' ? ICONS[mark.icon] : WrenchIcon;
  return (
    <span
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-zinc-300 bg-white text-zinc-800 shadow-xs',
        className,
      )}
      title={mark.label}
    >
      {mark.kind === 'logo' && !failed ? (
        // biome-ignore lint/performance/noImgElement: a 16px logo from a fixed host, no optimizing needed
        <img
          src={logoUrl(mark.slug)}
          alt=""
          width={16}
          height={16}
          className="size-4 object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon aria-hidden className="size-3.5" />
      )}
      <span className="sr-only">{mark.label}</span>
    </span>
  );
}
