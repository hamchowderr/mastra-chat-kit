# Reference: how OpenAI Dots is set up and used

Kept because the chat kit is heading toward the same kind of interface: one main
agent that hands work out to others, keeps working between conversations, and
needs the person only at the points that matter. Dots' setup and day-to-day flow
are the closest public example. This is a summary in our own words of Flavio
Copes' [A deep dive into OpenAI dots](https://flaviocopes.com/openai-dots/),
read on 2026-12-30. It records what the product does, so we can compare. It is not
a plan to build each part. See also [agent-monitor.md](agent-monitor.md) for the
research on monitoring many agents.

## What a dot is

A dot is an always-on agent with its own cloud computer and browser, its own
notes, the apps it is connected to, and a name and look. It coordinates: heavy
jobs go to ChatGPT Work or Codex as tasks of their own, and the dot checks the
result. Talking to the dot doesn't count against usage limits, but the tasks it
starts do.

## Setup, step by step

1. **Find it.** The dot sits in the sidebar under New chat, with a cloud-face icon.
2. **Meet your dot.** An intro screen, with the fine print on data and training.
3. **Connect Google** (Gmail, Calendar, Contacts, Drive), or skip it. The author
   skipped it, because the dot reads connected apps in the background.
4. **Choose where it works.** An always-on cloud browser, plus a "Your local
   computer" switch that is **on by default**. The author turned it off.
5. **First meeting.** The dot opens its own thread and introduces itself. You can
   rename it and change its look.

## Using it

- **A first job.** It acknowledged in about 10 seconds and answered in 35 to 85.
  A chip under the message showed what it was doing: a globe while browsing, a
  wrench while using a tool.
- **Give it a responsibility, not a request.** Briefs answer four questions: what
  to watch, what to do, what to leave alone, and when to check in. A request to
  summarize does not let it reply to anyone.
- **Keep work going.** Three ways: follow-ups it sets itself, fixed schedules
  (listed in a **Scheduled** section of the sidebar), and event triggers. Adding
  the dot to a channel does not make it watch that channel.
- **Where to reach it.** The ChatGPT app and voice; Slack and Teams, where it
  answers only you by default; its own email address (Dotmail), where only the
  account's own email can give it tasks; and `@dot` inside a shared page.
- **Its computer and yours.** The cloud browser opens in a split pane with a
  "Take over" bar, and sleeps when idle. Sign-in goes through a private form the
  model never sees. Your own computer connects under Devices, one at a time.
- **Coding work.** It delegates to Codex in a cloud or local environment; the
  example ends in a draft pull request, with merging left to the person.
- **Memory.** Conversation context, ChatGPT memory, and the dot's own notes. Notes
  can't be viewed or deleted one by one.
- **Permissions.** Some actions always need the person (money, passwords). An
  auto-review step decides whether an action runs, asks, hands off, or is
  blocked. Recurring approvals should be scoped narrowly. Custom rules sit apart
  from custom instructions.
- **Review and stop.** An Activity view across threads; separate stop controls for
  the main task, delegated tasks and scheduled runs. Stopping doesn't undo what
  is done.

## What the author disliked

- Local computer access on by default.
- No way to see or delete individual memory notes.
- A first greeting in the wrong language.
- "No recent activity" after it had clearly been browsing.
- The cloud browser falling asleep, and a tabs pane easy to confuse with it.
- Custom rules missing on his plan, and vague limits on deeper work.

## The author's advice for starting

Start with one weekly task in draft-only mode, then add a schedule, and only then
action-level rules.

## What this means for the chat kit

| Dots | Chat kit today |
| --- | --- |
| One main agent that hands work out | The main chat starts work threads (`start_thread`) |
| Delegated jobs are threads you can open and steer | Work threads open in the panel; `message_thread` steers them |
| Chip showing what it is doing now | Tool marks on messages and monitor rows |
| Activity view across threads | The agent monitor (`/monitor`) |
| Scheduled section | Schedules in the workbench (`start_schedule`) |
| Actions that always need you, auto-review | Approval cards and tool categories |
| Stop controls per task | Stop on each monitor row |
| A setup walkthrough on first use | None yet: a fresh kit opens straight into the chat |

Gaps worth noting from the comparison: a first-run walkthrough, an Activity view
that never says "nothing" while work is happening, and memory you can inspect.
