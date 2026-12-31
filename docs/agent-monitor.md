# Agent monitor: design and the research behind it

The agent monitor shows every agent a user has running: the main chat and each work
thread. This page records why it looks and behaves the way it does, including what
users of similar products have complained about and asked for. When you change the
monitor, check the change against this page, and add to it when you learn something new.

## What it shows

One row per agent, ordered by what needs the user first:

| Order | Status | Meaning |
| --- | --- | --- |
| 1 | Needs you | Waiting on an approval or an answer |
| 2 | Failed | The run crashed; the reason is shown, never hidden |
| 3 | No signal | The live feed dropped; the row says so instead of guessing |
| 4 | Quiet | A run is in progress but nothing has happened for a while |
| 5 | Working | A run is in progress |
| 6 | Paused | A goal or every schedule of the thread is on hold; Resume restarts it |
| 7 | Queued | A work thread waiting for a free slot |
| 8–10 | Stopped, Done, Sleeping | At rest |

Each agent has its own bloub shape and color (shapes from `@meowsora/bloub-core`, chosen
2026-12-30), so the writer, researcher, coder, reviewer and data agents can be told
apart without reading. There are twelve shapes and twelve colors, which make 144 looks: the
server saves a number for each agent the first time it sees it (`lib/agent-seats.ts`), so
no two of the first 144 agents look alike and adding one never changes another. Every pair of
colors is measured by a test, with normal sight and with red-green color blindness. The status is always on screen, never only on hover. Buttons
appear only on rows that need the user.

## The Agents page: circles and stories

In the kit, `/monitor` opens in the chat's own frame with the same sidebar, where it is called
Agents. It is one screen that never scrolls down, with 6 agents or with 200:

- **One row of faces**, one per agent, also when nothing runs. The ring says the state: yellow
  waits on you, red failed, a turning ring works, a full ring has something you have not opened,
  a thin gray one has nothing new. The bubble and the button's name say the same without color.
- **The order is set when the page opens**: waiting, failed, working or new, the rest. After that
  only an agent that starts waiting or fails moves, so nothing slips away under the pointer.
- **One open story** under the row: one agent in its color. It has at most four parts, each with
  its name under a line at the top, and only those with content: *Needs you* (or *Failed*), *Now*,
  *Earlier* and *Knowledge*. Beside the words is the thing itself: what it asks, what it does, its
  last conversations, or the topics it reads most.
- **Approve, Decline, Stop and Resume** are on the story. After an answer a button leads to the
  next one that waits. A conversation that ends while it is open stays until you go on.
- **It moves on by itself** after 6 seconds, but never away from a part that needs an answer, under
  the mouse, with the keyboard on something in it, while motion is paused, or with reduced motion.
- **Keys**: Left and Right turn the story, and go along the row when a face has the focus (Home and
  End go to its ends). The Tab key stops at the row once. *Find an agent* opens the first match with
  Enter.
- **Without a connection** the last known state stays, and the page says it may be out of date.

The logic is in `lib/agent-controller/agent-stories.ts`, the page in `components/app/`. The
installed `chat-monitor` item is the list described above: it brings its own title and fits any
page.

## How the avatar says it

Eyes and one bubble at the lower right change with the status. No two statuses share a
mark, so none depends on its color.

| Status | Bubble | Eyes |
| --- | --- | --- |
| Queued | Clock, in the body's color | Plain, dimmed body |
| Working | None, a line runs around the body | Plain, reading |
| Working, using a tool | The tool's color picture or logo on white | Plain, reading |
| Working, with a helper | A small second agent | Plain, reading |
| Paused | Lilac, two bars | Half open |
| Gone quiet | Orange, hourglass | Small dots |
| Waiting on you | Yellow, question mark | Wide |
| Done | Green, check | Happy |
| Failed | Red, exclamation mark | Crossed |
| Stopped | Light grey, stop square | Flat, dimmed body |
| Sleeping | Blue, Zs | Closed, dimmed body |
| No signal | Light grey, crossed-out signal | Plain, in an empty outline |

- A command shows the Windows, Apple or Linux logo of the system it runs on, which the
  feed's snapshot states (`system`, server `lib/workspace.ts` `commandSystem`). An unknown
  system, an unknown tool or a logo that fails to load shows the wrench.
- Motion is calm: the line takes 8 seconds a turn, reading eyes move every 2.6 seconds, an
  agent that waits on you sways about once a second. Pause motion and the system's
  reduced-motion setting stop all of it.
- Bodies, dimmed ones included, and bubbles keep at least 3:1 with the page in both themes
  (`tests/agent-controller/agent-avatar.test.tsx`).

## Where the status comes from

- Live: the server's monitor feed (`GET /agent-controller/monitor`, server
  `lib/agent-status.ts`), built on AgentController session events. Mastra PR
  [#33774](https://github.com/mastra-ai/mastra/pull/33774) adds `run_status` events in
  the same shape; swap to it once it ships.
- Answers: Mastra sends no event when an approval or a question is answered, only
  `tool_end` once the tool is through. While a thread waits, the server reads the
  Session's display state twice a second, so the row says Working from the moment of the
  answer, not when the run ends. A tool is named only while it runs.
- Connection: the feed sends a `heartbeat` event every 15 seconds. After 2.5 missed ones
  every row says No signal and the page opens a new connection, which starts with a
  fresh snapshot. This catches a connection that goes silent without an error.
- Goals: `agent.getObjective({ threadId })` and the `goal_evaluation` event. A goal is
  paused by Mastra when its budget (`maxRuns`) runs out; Resume raises the budget and
  sets it active (Mastra docs: "Budget exhausted → paused. Raise maxRuns, then resume").
- Schedules: `mastra.schedules` (`pause` / `resume`). Resume goes through the kit's
  `POST /agent-controller/schedules/:id/resume`, which only resumes the caller's own
  schedule.
- After a restart, a work thread with no live record shows its stored status.

## Checks that back it

- Truth tests (server `tests/integration/agent-status.test.ts`, web
  `tests/agent-controller/agent-monitor.test.tsx`): a crashed run shows Failed with
  the reason; a restart never leaves a thread shown as running or waiting; a cut
  connection shows No signal and recovers; a silent command shows Working, then quiet.
- Size (`e2e/agents-size.spec.ts`, `e2e/phones.spec.ts`): 6 to 200 agents on one screen, on
  a computer and on six phones, with nothing cut off.
- Load (`e2e/monitor-load.spec.ts`, opt-in with `MONITOR_LOAD=1`): 50 agents, 25
  updates a second for 10 seconds. Measured 2026-12-31 on the Agents page: 60 fps, p95
  update delay 2 ms; with 200 agents 59 fps and 20 ms.

## What users and research say

Researched 2026-12-30, from GitHub issues, vendor forums, Hacker News, guides by people
running many agents, and papers. Complaints come first, because they show what the
products got wrong.

### 1. "I can't tell which one needs me" (the most common complaint)

- Claude Code users have filed the same request many times: with several sessions
  running, nobody can tell which one is blocked on an approval or a question.
  [#36885](https://github.com/anthropics/claude-code/issues/36885),
  [#10532](https://github.com/anthropics/claude-code/issues/10532) (sound when an
  approval appears), [#26581](https://github.com/anthropics/claude-code/issues/26581)
  (separate alerts for "finished" and "waiting for input"),
  [#2654](https://github.com/anthropics/claude-code/issues/2654) and
  [#26394](https://github.com/anthropics/claude-code/issues/26394) (one view of all
  sessions), [#82764](https://github.com/anthropics/claude-code/issues/82764) (one
  "pending approvals" panel).
- [#110200](https://github.com/anthropics/claude-code/issues/110200) goes further: for
  each session show who it is waiting on, what it asked, and since when, sorted, with
  overdue waits flagged.
- People lose ten minutes or more to a terminal silently stuck on a permission prompt
  ([zuse.sh](https://www.zuse.sh/blog/run-multiple-claude-code-agents-in-parallel)).
  Cursor's agent also waits for input without saying so, and its hooks can say
  "finished" but not "blocked"
  ([DEV](https://dev.to/greatworkco/why-cursors-agent-waits-for-input-without-telling-you-and-the-fix-j68),
  [guide](https://anotifier.io/guides/cursor-agent-notifications/)).
- Grok Bot only shows working when you hover over its icon
  ([Cursor forum](https://forum.cursor.com/t/grok-bot-no-glanceable-working-finishing-signal-unless-the-pointer-is-on-the-bot-icon/168456)).

### 2. "The character doesn't tell me anything"

- Dots users: the avatar looks asleep unless it is replying, so you can't tell working
  from waiting, blocked, idle or done. It can stop silently instead of saying it is
  blocked. They ask for an avatar that reflects real activity, a one-line summary of the
  current task and next step, and an activity view with prepared, started, blocked and
  verified states
  ([OpenAI forum](https://community.openai.com/t/feedback-on-dots-core-reliability-workflow-design-computer-control-and-user-experience/1415064)).
- Hacker News found the cute mascots off-putting for serious work, and compared them to
  Clippy and to Grok's ([HN](https://news.ycombinator.com/item?id=49896604)). The
  character should help recognition, not replace information.

### 3. "The status lies, or the screens disagree"

- Codex Cloud showed one task as Failed in the list, Working on its page and Pending in
  the CLI at the same time ([openai/codex#46174](https://github.com/openai/codex/issues/46174)).
- Codex users ask for a visible queue (pending, running, completed, failed, cancelled),
  logs when a task fails, a way to tell progress from repeated failed attempts, and
  history filtered by "waiting for user"
  ([OpenAI forum](https://community.openai.com/t/codex-cloud-web-has-compounding-reliability-observability-and-workflow-problems-that-make-long-running-tasks-difficult-to-trust/1397259)).
  A request for per-task status in parallel runs was closed as not planned
  ([openai/codex#3281](https://github.com/openai/codex/issues/3281)).
- Dots blurs "sent", "started" and "done", and reports success before checking it.

### 4. "Too many alerts" and oversight fatigue

- Notifications are noisy, duplicated or don't say which agent; people limit them to
  permission prompts only ([DEV](https://dev.to/shobhanbiswas11/tmux-claude-code-run-several-agents-in-parallel-and-get-a-ping-when-one-finishes-1d6f),
  [authon](https://blog.authon.dev/claude-code-tmux-parallel-agents-setup-and-ceiling)).
- Lessons from running many agents ([Josh Morony](https://www.joshmorony.com/effectively-manage-attention-across-multiple-coding-agents/)):
  keep an always-visible overview separate from alerts; alert only when the person is
  looking elsewhere; one alert per state change; clear an alert once seen; counts
  first; "finished but unseen" is the state that wastes the most time.
- Research: one reviewer can't oversee many agents without fatigue, and alert volume can
  bury what matters ([Oversight Has a Capacity](https://arxiv.org/pdf/2606.08919)); a
  BCG survey of 1,488 workers found the most fatigue among people overseeing several
  agents at once (reported by HBR, March 2026).

### 5. "A dashboard, not a chat"

- Once two or three agents run, a transcript says what happened, not what is true now.
  Proposed row: task, state (working, waiting on you, done, error), alive or not, last
  output, cost so far, and "waiting on you since", oldest first
  ([DEV](https://dev.to/tl77/parallel-agents-need-a-dashboard-not-chat-4ic3)).
- Products converging on this: Grok Bot's list, Dots' task rows, GitHub Agent HQ's
  "mission control" ([GitHub blog](https://blog.github.com/news-insights/company-news/welcome-home-agents/)),
  LangChain's [Agent Inbox](https://github.com/langchain-ai/agent-inbox) (interrupts as
  an inbox you accept, edit, answer or ignore), and many small dashboards that turn a
  row orange when its agent needs input
  ([example](https://github.com/andrei-cicortas/agents-dashboard)).
- Design guidance: each agent's own state, waiting first, never merge failures, never
  color alone ([pattern](https://jackiecurry.github.io/rad/patterns/multi-agent-orchestration/parallel-execution-state.html));
  only what needs the person should stand out
  ([ParallelPilot](https://arxiv.org/pdf/2609.33113),
  [CHI 2026](https://heal-workshop.github.io/chi2026_papers/Managing%20Multi-Agent%20Research%20Systems%20A%20Dashboard%20for%20Human%20Oversight%20of%20Coordin.pdf)).

### How ours answers each

| Complaint | Our monitor |
| --- | --- |
| Can't tell who needs me | Needs you sorts first, with a bar, its own sway and label, the count in the header and tab title, and Approve on the row |
| Waiting since when | Every row shows how long it has been in its status |
| Character says nothing | Each status has its own eyes and mark, and the text label always sits beside it |
| Status lies | Status comes from Mastra's run outcomes; truth tests cover crash, restart, cut connection and silent commands; a dropped feed says No signal |
| Can't recognize agents | Rows with a distinct shape and color per agent |

### Added after the research (2026-12-30)

All five gaps the research found were built:

- **Finished but unread.** A Done or Failed row shows "Unread" until the thread is opened,
  from the monitor or anywhere in the chat (`markThreadSeen`, kept in the browser).
- **What it waits on.** The row says what the agent asks in one line: a question's text,
  or the approval's most telling argument (a command, URL or path), from the server's
  status record (`ask`).
- **Counts first.** The header reads "1 needs you · 2 working · 1 unread", and the tab
  title shows how many wait on the user, as "(1) Agents".
- **Alerts when away.** Opt-in browser notifications, only while the tab is hidden, only
  for Waiting on you and Failed, one per change, closed when the user comes back.
- **Cost so far.** Each row shows tokens and Mastra's estimated cost for its thread,
  from Mastra's own token metrics grouped by thread (the same metrics `TokenCostControl`
  reads; `GET /agent-controller/monitor/costs`). Without observability storage the line
  is simply left out.

Before building a new monitor feature, search these trackers again; new complaints keep
arriving.
