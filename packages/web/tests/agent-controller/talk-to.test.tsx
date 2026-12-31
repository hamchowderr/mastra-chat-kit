import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AgentControllerChat } from '@/components/chat/agent-controller-chat';
import { ChatSwitcher } from '@/components/chat/chat-switcher';
import { NewGroupDialog } from '@/components/chat/new-group';
import { TalkTo } from '@/components/chat/talk-to';
import { AgentFace, BODY_COLORS } from '@/components/monitor/agent-face';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAgentControllerChat } from '@/lib/agent-controller/use-agent-controller-chat';

// Where a person picks or reads an agent in the chat, it has the face it has on the monitor.

const SPECIALISTS = [
  { id: 'writer', modeId: 'as-writer', name: 'Writer' },
  { id: 'review', modeId: 'as-review', name: 'Reviewer' },
];
const face = (name: string) =>
  screen.getByRole('button', { name }).querySelector('svg')?.outerHTML ?? '';
const drawing = (agentId: string, inverse = false) =>
  render(<AgentFace agentId={agentId} inverse={inverse} className="size-5" />).container.innerHTML;

describe('TalkTo', () => {
  it("shows each agent's own face, and the button keeps just the name", () => {
    render(<TalkTo specialists={SPECIALISTS} value={undefined} onChange={() => undefined} />);
    expect(face('Chat')).toBe(drawing('chat', true));
    expect(face('Writer')).toBe(drawing('writer'));
    expect(face('Reviewer')).toBe(drawing('review'));
  });

  it('turns the face around on the picked button, so it stays visible there', () => {
    render(<TalkTo specialists={SPECIALISTS} value="as-writer" onChange={() => undefined} />);
    expect(face('Writer')).toContain(BODY_COLORS.amber.inverse);
    expect(face('Chat')).toContain(BODY_COLORS.violet.className);
  });

  it('picks an agent by its mode', () => {
    const onChange = vi.fn();
    render(<TalkTo specialists={SPECIALISTS} value={undefined} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reviewer' }));
    expect(onChange).toHaveBeenCalledWith('as-review');
  });
});

describe('group threads', () => {
  it('shows a face on each member in the New group dialog, and turns it around when picked', () => {
    render(
      <NewGroupDialog
        open
        onOpenChange={() => undefined}
        specialists={SPECIALISTS}
        onStarted={() => undefined}
      />,
    );
    expect(face('Writer')).toBe(drawing('writer'));
    fireEvent.click(screen.getByRole('button', { name: 'Writer' }));
    expect(face('Writer · lead')).toBe(drawing('writer', true));
    expect(face('Reviewer')).toBe(drawing('review'));
  });

  it("shows the speaker's face beside each reply, and the plain bot in any other chat", () => {
    const show = (members: typeof SPECIALISTS) => {
      const { result } = renderHook(() => useAgentControllerChat());
      const controller = {
        ...result.current,
        transcript: {
          ...result.current.transcript,
          members,
          speakers: { m1: 'review' },
          messages: [
            { id: 'm1', role: 'assistant' as const, content: [{ type: 'text', text: 'Hi.' }] },
          ],
        },
      };
      return render(
        <TooltipProvider>
          <AgentControllerChat controller={controller as typeof result.current} />
        </TooltipProvider>,
      ).container.innerHTML;
    };
    const reviewer = render(<AgentFace agentId="review" className="size-7" />).container.innerHTML;
    expect(show(SPECIALISTS)).toContain(reviewer);
    expect(show([])).not.toContain(reviewer);
  });

  it("puts the members' faces on a group's tag in the list, three at most", async () => {
    const at = new Date().toISOString();
    const base = { archived: false, createdAt: at, updatedAt: at, group: true };
    const members = ['writer', 'review', 'research', 'code'].map((id) => ({ id, name: id }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          threads: [
            { ...base, id: 'g1', title: 'Newsletter', members },
            { ...base, id: 'g2', title: 'From an older server' },
          ],
          schedules: [],
        }),
      ),
    );
    render(
      <TooltipProvider>
        <ChatSwitcher />
      </TooltipProvider>,
    );
    const tagged = (await screen.findByText('Newsletter')).closest('button');
    expect(tagged).toHaveTextContent('Group');
    expect(tagged?.querySelectorAll('svg')).toHaveLength(3);
    const older = screen.getByText('From an older server').closest('button');
    expect(older).toHaveTextContent('Group');
    expect(older?.querySelectorAll('svg')).toHaveLength(0);
    vi.unstubAllGlobals();
  });
});
