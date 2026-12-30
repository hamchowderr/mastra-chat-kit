// Which mark the agent monitor draws for the tool an agent is using (bead
// mastra-chat-kit-0z6.4). "Working" alone doesn't say whether it is searching the web,
// editing a file or using an outside app, so each tool gets a picture, or a connected
// platform's logo. No imports: the server's tool test reads this table to check that every
// tool the kit offers has a mark.

/** The pictures a mark can use; components/monitor/tool-mark.tsx draws each one. */
export type ToolIcon =
  | 'globe'
  | 'browser'
  | 'brain'
  | 'file'
  | 'folder'
  | 'search'
  | 'terminal'
  | 'screen'
  | 'database'
  | 'image'
  | 'calendar'
  | 'target'
  | 'helper'
  | 'question'
  | 'checklist'
  | 'threads'
  | 'plan'
  | 'weather'
  | 'wrench';

export type ToolMark =
  | { kind: 'icon'; icon: ToolIcon; label: string }
  | { kind: 'logo'; slug: string; label: string };

const icon = (name: ToolIcon, label: string): ToolMark => ({ kind: 'icon', icon: name, label });

/** Built-in tools, by the exact name the agent is offered. */
export const TOOL_MARKS: Readonly<Record<string, ToolMark>> = {
  // The web: Firecrawl's search and scrape, and the browser.
  firecrawl_search: icon('globe', 'Searching the web'),
  firecrawl_scrape: icon('globe', 'Reading a web page'),
  // Memory and Knowledge.
  knowledge_search: icon('brain', 'Searching Knowledge'),
  knowledge_read: icon('brain', 'Reading Knowledge'),
  knowledge_list: icon('brain', 'Listing Knowledge'),
  knowledge_activity: icon('brain', 'Checking Knowledge changes'),
  knowledge_note: icon('brain', 'Noting in Knowledge'),
  knowledge_page: icon('brain', 'Editing Knowledge'),
  knowledge_pin: icon('brain', 'Pinning Knowledge'),
  knowledge_sequence: icon('brain', 'Ordering Knowledge pages'),
  // Workspace files.
  mastra_workspace_read_file: icon('file', 'Reading a file'),
  mastra_workspace_write_file: icon('file', 'Writing a file'),
  mastra_workspace_edit_file: icon('file', 'Editing a file'),
  mastra_workspace_ast_edit: icon('file', 'Editing code'),
  mastra_workspace_apply_patch: icon('file', 'Applying a patch'),
  mastra_workspace_delete: icon('file', 'Deleting a file'),
  mastra_workspace_file_stat: icon('file', 'Checking a file'),
  mastra_workspace_list_files: icon('folder', 'Listing files'),
  mastra_workspace_mkdir: icon('folder', 'Making a folder'),
  mastra_workspace_grep: icon('search', 'Searching files'),
  mastra_workspace_search: icon('search', 'Searching the workspace'),
  mastra_workspace_index: icon('search', 'Indexing the workspace'),
  mastra_workspace_lsp_inspect: icon('search', 'Inspecting code'),
  // Commands in the sandbox.
  mastra_workspace_execute_command: icon('terminal', 'Running a command'),
  mastra_workspace_get_process_output: icon('terminal', 'Reading command output'),
  mastra_workspace_kill_process: icon('terminal', 'Stopping a command'),
  mastra_workspace_restart_sandbox: icon('terminal', 'Restarting the sandbox'),
  // The sandbox's computer: screen, mouse and keyboard (one mark for all of them).
  mastra_workspace_computer_accessibility_act: icon('screen', 'Using the computer'),
  mastra_workspace_computer_accessibility_set_text: icon('screen', 'Using the computer'),
  mastra_workspace_computer_accessibility_tree: icon('screen', 'Using the computer'),
  mastra_workspace_computer_click: icon('screen', 'Using the computer'),
  mastra_workspace_computer_double_click: icon('screen', 'Using the computer'),
  mastra_workspace_computer_drag: icon('screen', 'Using the computer'),
  mastra_workspace_computer_get_screen_info: icon('screen', 'Using the computer'),
  mastra_workspace_computer_move_mouse: icon('screen', 'Using the computer'),
  mastra_workspace_computer_press_key: icon('screen', 'Using the computer'),
  mastra_workspace_computer_right_click: icon('screen', 'Using the computer'),
  mastra_workspace_computer_screenshot: icon('screen', 'Using the computer'),
  mastra_workspace_computer_scroll: icon('screen', 'Using the computer'),
  mastra_workspace_computer_type: icon('screen', 'Using the computer'),
  mastra_workspace_computer_wait: icon('screen', 'Using the computer'),
  // Dolt.
  doltQuery: icon('database', 'Querying data'),
  doltHistory: icon('database', 'Reading data history'),
  doltWrite: icon('database', 'Changing data'),
  // Making things and running on their own.
  generateImage: icon('image', 'Making an image'),
  start_schedule: icon('calendar', 'Scheduling a run'),
  stop_schedule: icon('calendar', 'Stopping a schedule'),
  list_schedules: icon('calendar', 'Listing schedules'),
  setGoal: icon('target', 'Setting a goal'),
  subagent: icon('helper', 'Starting a helper'),
  // The controller's own tools.
  ask_user: icon('question', 'Asking you'),
  submit_plan: icon('plan', 'Sending a plan'),
  task_write: icon('checklist', 'Writing tasks'),
  task_update: icon('checklist', 'Updating tasks'),
  task_complete: icon('checklist', 'Finishing a task'),
  task_check: icon('checklist', 'Checking tasks'),
  start_thread: icon('threads', 'Starting a thread'),
  list_threads: icon('threads', 'Listing threads'),
  read_thread: icon('threads', 'Reading a thread'),
  message_thread: icon('threads', 'Messaging a thread'),
  suggest_threads: icon('threads', 'Suggesting threads'),
  pass_turn: icon('threads', 'Passing the turn'),
  // The demo tool.
  getWeather: icon('weather', 'Checking the weather'),
};

/**
 * Platforms with a logo at logos.composio.dev. An unknown name there returns a gray
 * placeholder rather than an error, so only these slugs are ever requested.
 */
export const KNOWN_LOGOS: readonly string[] = [
  'airtable',
  'asana',
  'clickup',
  'discord',
  'dropbox',
  'figma',
  'github',
  'gitlab',
  'gmail',
  'googlecalendar',
  'googledocs',
  'googledrive',
  'googlesheets',
  'hubspot',
  'jira',
  'linear',
  'notion',
  'outlook',
  'salesforce',
  'shopify',
  'slack',
  'stripe',
  'supabase',
  'telegram',
  'trello',
  'vercel',
  'whatsapp',
  'zendesk',
  'zoom',
];

/** The logo URL for a known platform slug. No key is needed. */
export const logoUrl = (slug: string) => `https://logos.composio.dev/api/${slug}`;

const WRENCH: ToolMark = icon('wrench', 'Using a tool');

/** Turns `GITHUB_CREATE_ISSUE` or `github_create_issue` into "Create issue". */
function actionLabel(rest: string): string {
  const words = rest.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words[0]?.toUpperCase() + words.slice(1) : 'Using a tool';
}

/**
 * The mark for a tool name: its built-in mark, the browser's, a known platform's logo
 * (a connector tool named `<platform>_<action>`), or the wrench.
 */
export function toolMark(name: string | undefined): ToolMark {
  if (!name) return WRENCH;
  const builtIn = TOOL_MARKS[name];
  if (builtIn) return builtIn;
  if (name.startsWith('browser_')) return icon('browser', 'Using the browser');
  const lower = name.toLowerCase();
  const slug = [...KNOWN_LOGOS]
    .sort((a, b) => b.length - a.length)
    .find((s) => lower === s || lower.startsWith(`${s}_`));
  if (slug) {
    return { kind: 'logo', slug, label: actionLabel(lower.slice(slug.length)) };
  }
  return WRENCH;
}
