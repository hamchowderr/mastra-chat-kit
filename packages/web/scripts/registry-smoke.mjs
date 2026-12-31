/**
 * Registry install smoke test — proves a consumer can actually install this kit.
 *
 *   node packages/web/scripts/registry-smoke.mjs
 *
 * It stands up a throwaway project the way a real consumer would, installs the
 * chat layer into it, and asserts the result typechecks and builds:
 *
 *   1. build the registry (gen-registry.mjs + `shadcn build` -> public/r)
 *   2. serve public/ over http, so `@mastra-chat-kit/{name}` resolves
 *   3. `shadcn init --base radix`, then pin iconLibrary to lucide
 *   4. `shadcn add @mastra-chat-kit/chat`
 *   5. assert the expected files landed
 *   6. `tsc --noEmit` -> 0 errors, then `next build` -> exit 0
 *   7. a SECOND clean project with only `chat-panel` installed: same checks
 *
 * Why it serves LOCALLY rather than hitting the hosted registry: this has to
 * catch a broken manifest before it is deployed, and public/r is gitignored so
 * it only exists as a build artifact. Pass --hosted <url> to additionally check
 * a deployed registry answers (that is the other half of bd mastra-chat-kit-7zt).
 *
 * Two exposures this is designed to catch:
 *   - UPSTREAM: the chat item declares full-URL registryDependencies against
 *     ai-sdk.dev. If Vercel renames an item or has an outage, new installs break.
 *     On install failure this probes every upstream URL and names the one that
 *     404'd, rather than reporting a generic "install failed".
 *   - OURS: a manifest that references files nobody ships, or a deploy that
 *     silently 404s every consumer.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(fileURLToPath(import.meta.url), '../..');
const PORT = Number(process.env.SMOKE_PORT ?? 8931);
const WORK = join(tmpdir(), `mck-smoke-${process.pid}`);
const PROJECT = join(WORK, 'consumer');
const hostedArg = process.argv.indexOf('--hosted');
const HOSTED = hostedArg > -1 ? process.argv[hostedArg + 1] : null;

// Which shadcn base to scaffold the consumer on.
//
//   radix (default) — the SUPPORTED base. Type errors here are real failures.
//   base            — Base UI, what a bare `shadcn init` gives you since CLI 4.x
//                     (`--defaults` resolves to `--preset=base-nova`). Our own
//                     components port fine (the CLI rewrites `asChild` to
//                     `render`); the upstream Vercel AI Elements do not, because
//                     they are Radix-authored. Measuring exactly which ones fail
//                     is bd mastra-chat-kit-68j.
//
// --report prints the grouped error summary and exits 0 instead of failing, so a
// Base UI run can be used to MEASURE before anything is fixed.
const baseArg = process.argv.indexOf('--base');
const BASE = baseArg > -1 ? process.argv[baseArg + 1] : 'radix';
const REPORT = process.argv.includes('--report');
if (BASE !== 'radix' && BASE !== 'base') {
  console.error(`--base must be "radix" or "base" (got ${BASE})`);
  process.exit(1);
}
// `--base` selects the primitive library (base | radix | aria) and `--preset` the
// theme; the resulting `style` is "<base>-<preset>". NB: `shadcn init --help`
// advertises `--defaults` as `--preset=base-nova`, but the preset validator
// rejects that value — base-nova is the STYLE name, not a preset. Verified on
// CLI 4.16.0, 2026-08-02: valid presets are nova, vega, maia, lyra, mira, luma,
// sera, rhea.
const INIT_BASE_ARGS =
  BASE === 'radix'
    ? ['--base', 'radix', '--preset', 'maia']
    : ['--base', 'base', '--preset', 'nova'];

// What a correct install must produce. These counts are the contract; if the
// registry legitimately grows, update them here in the same commit.
const EXPECT = {
  'components/chat': 20, // + chat-frame.tsx, tool-steps.tsx (chat-tool-views), turn-extras.tsx, workbench-knowledge.tsx, talk-to.tsx, new-group.tsx
  'components/ai-elements': 5, // OUR vendored ones; upstream adds more on top
  'app/api': 19, // route.ts files (+ agent-controller/agent-seats, agent-controller/monitor, monitor/costs, schedules/[id]/resume, threads/group)
};

let server;
const started = Date.now();

function log(msg) {
  const s = ((Date.now() - started) / 1000).toFixed(0).padStart(3);
  console.log(`[${s}s] ${msg}`);
}

const quoteArg = (a) => (/[\s"^&|<>]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

function run(cmd, args, opts = {}) {
  return new Promise((res) => {
    const win = process.platform === 'win32';
    // On Windows npx/tsc/next are .cmd shims, and Node refuses to spawn those
    // directly (CVE-2024-27980) — they need a shell. But passing an args ARRAY
    // alongside shell:true is deprecated (DEP0190), so build one pre-quoted
    // command string instead. POSIX takes the normal argv form.
    const base = {
      cwd: opts.cwd ?? WEB,
      windowsHide: true,
      env: { ...process.env, ...opts.env },
    };
    const p = win
      ? spawn([cmd, ...args].map(quoteArg).join(' '), { ...base, shell: true })
      : spawn(cmd, args, base);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => res({ code, out }));
  });
}

async function die(msg, detail) {
  console.error(`\n✗ ${msg}`);
  if (detail) console.error(detail.split('\n').slice(-40).join('\n'));
  server?.close();
  rmSync(WORK, { recursive: true, force: true });
  process.exit(1);
}

/** Name the upstream dependency that broke, instead of "install failed". */
async function diagnoseUpstream() {
  const manifest = JSON.parse(readFileSync(join(WEB, 'registry.json'), 'utf8'));
  const urls = [
    ...new Set(
      manifest.items.flatMap((i) => i.registryDependencies.filter((d) => d.startsWith('http'))),
    ),
  ];
  console.error(`\nProbing ${urls.length} upstream registryDependencies:`);
  const broken = [];
  for (const url of urls) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (!r.ok) {
        broken.push(`${r.status} ${url}`);
        console.error(`  ✗ ${r.status} ${url}`);
      }
    } catch (err) {
      broken.push(`ERR ${url}`);
      console.error(`  ✗ ERR ${url} — ${err.message}`);
    }
  }
  if (!broken.length) console.error('  all upstream URLs answer; the break is on our side');
  return broken;
}

// ── 1. Build the registry ────────────────────────────────────────────────────
log('building registry');
{
  const { code, out } = await run('node', ['scripts/gen-registry.mjs']);
  if (code !== 0) await die('gen-registry.mjs failed (manifest is inconsistent)', out);
  const build = await run('npx', ['--yes', 'shadcn@latest', 'build']);
  if (build.code !== 0) await die('`shadcn build` failed', build.out);
}
if (!existsSync(join(WEB, 'public/r/chat.json'))) {
  await die('public/r/chat.json missing after build — nothing to serve');
}

// ── 2. Serve it ──────────────────────────────────────────────────────────────
await new Promise((res) => {
  server = createServer(async (req, rq) => {
    try {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
      const body = await readFile(join(WEB, 'public', rel));
      rq.writeHead(200, { 'content-type': 'application/json' });
      rq.end(body);
    } catch {
      rq.writeHead(404);
      rq.end('not found');
    }
  }).listen(PORT, '127.0.0.1', res);
});
log(`serving public/ on :${PORT}`);

if (HOSTED) {
  const r = await fetch(`${HOSTED.replace(/\/$/, '')}/r/chat.json`).catch(() => null);
  if (!r?.ok)
    await die(`hosted registry did not answer: ${HOSTED} (${r?.status ?? 'network error'})`);
  log(`hosted registry OK: ${HOSTED}`);
}

// ── 3. Scaffold a consumer at the SUPPORTED base ─────────────────────────────
rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });

/** A fresh shadcn Next project at WORK/<name>, pointed at the local registry. */
async function scaffold(name) {
  const dir = join(WORK, name);
  log(`scaffolding ${name} (shadcn init ${INIT_BASE_ARGS.join(' ')})`);
  const { code, out } = await run(
    'npx',
    [
      '--yes',
      'shadcn@latest',
      'init',
      '--template',
      'next',
      ...INIT_BASE_ARGS,
      '--name',
      name,
      '--yes',
      '--no-monorepo',
      '--cwd',
      WORK,
    ],
    { cwd: WORK },
  );
  if (code !== 0) await die(`shadcn init failed (${name})`, out);
  if (!existsSync(join(dir, 'components.json')))
    await die(`init produced no components.json (${name})`);

  // Pin the icon library BEFORE installing. On hugeicons, shadcn's own
  // ui/spinner.tsx does not typecheck (reproduced in a bare shadcn project), and
  // every component here imports lucide-react anyway.
  const f = join(dir, 'components.json');
  const j = JSON.parse(readFileSync(f, 'utf8'));
  j.iconLibrary = 'lucide';
  j.registries = { '@mastra-chat-kit': `http://127.0.0.1:${PORT}/r/{name}.json` };
  writeFileSync(f, JSON.stringify(j, null, 2));
  log(`${name} ready — style=${j.style}, iconLibrary=${j.iconLibrary}`);
  return dir;
}

/** `shadcn add` one item into a project. */
async function add(dir, item) {
  return run('npx', ['--yes', 'shadcn@latest', 'add', `@mastra-chat-kit/${item}`, '--yes'], {
    cwd: dir,
  });
}

await scaffold('consumer');

// ── 4. Install ───────────────────────────────────────────────────────────────
log('installing @mastra-chat-kit/chat');
{
  const { code, out } = await add(PROJECT, 'chat');
  if (code !== 0) {
    const broken = await diagnoseUpstream();
    await die(
      broken.length
        ? `install failed — ${broken.length} upstream dependency/ies unreachable:\n  ${broken.join('\n  ')}`
        : 'install failed (upstream is fine — check the manifest)',
      out,
    );
  }
}

// The SECOND skin, installed into the SAME project. This is the real proof that
// skins are independent: chat-minimal must not depend on `chat`, both must resolve
// the shared engine + tool-views to the same files, and the two must coexist and
// compile together (the tsc + next build below cover both). See bd 23d.
log('installing @mastra-chat-kit/chat-minimal (second skin, same project)');
{
  const { code, out } = await add(PROJECT, 'chat-minimal');
  if (code !== 0) await die('chat-minimal install failed', out);
}
// And the THIRD skin, the side panel, into the same project.
log('installing @mastra-chat-kit/chat-panel (third skin, same project)');
{
  const { code, out } = await add(PROJECT, 'chat-panel');
  if (code !== 0) await die('chat-panel install failed', out);
}
// And the agent monitor, which builds on the same engine and routes.
log('installing @mastra-chat-kit/chat-monitor (agent monitor, same project)');
{
  const { code, out } = await add(PROJECT, 'chat-monitor');
  if (code !== 0) await die('chat-monitor install failed', out);
}

// ── 5. Assert the files landed ───────────────────────────────────────────────
// A plain walk rather than fs.globSync — that is still experimental on Node 22,
// which is what CI runs.
const { readdirSync } = await import('node:fs');
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const counts = {
  'components/chat': walk(join(PROJECT, 'components/chat')).filter((f) => f.endsWith('.tsx'))
    .length,
  'app/api': walk(join(PROJECT, 'app/api')).filter((f) => f.endsWith('route.ts')).length,
};
const OURS = ['agent', 'code-block', 'context', 'image', 'tool'];
const missingElements = OURS.filter(
  (n) => !existsSync(join(PROJECT, `components/ai-elements/${n}.tsx`)),
);

const problems = [];
if (counts['components/chat'] !== EXPECT['components/chat']) {
  problems.push(
    `components/chat: got ${counts['components/chat']}, expected ${EXPECT['components/chat']}`,
  );
}
if (counts['app/api'] !== EXPECT['app/api']) {
  problems.push(`app/api route handlers: got ${counts['app/api']}, expected ${EXPECT['app/api']}`);
}
if (missingElements.length)
  problems.push(`vendored elements missing: ${missingElements.join(', ')}`);
if (!existsSync(join(PROJECT, 'lib/mastra-proxy.ts'))) problems.push('lib/mastra-proxy.ts missing');
// The second skin, and the shared renderers it resolves to via chat-tool-views —
// if that dependency is ever dropped, chat-minimal installs without tool-views and
// fails to compile, so assert the file rather than just the skin.
if (!existsSync(join(PROJECT, 'components/chat-minimal/minimal-chat.tsx')))
  problems.push('components/chat-minimal/minimal-chat.tsx missing (second skin)');
if (!existsSync(join(PROJECT, 'components/chat-panel/chat-panel.tsx')))
  problems.push('components/chat-panel/chat-panel.tsx missing (third skin)');
if (!existsSync(join(PROJECT, 'components/chat/transcript.tsx')))
  problems.push('components/chat/transcript.tsx missing (shared by every skin)');
if (!existsSync(join(PROJECT, 'components/chat/tool-views.tsx')))
  problems.push('components/chat/tool-views.tsx missing (shared by both skins)');
if (!existsSync(join(PROJECT, 'components/monitor/agent-monitor.tsx')))
  problems.push('components/monitor/agent-monitor.tsx missing (agent monitor)');
if (problems.length) await die(`installed tree is wrong:\n  ${problems.join('\n  ')}`);
log(
  `files OK — ${counts['components/chat']} chat components, ${counts['app/api']} routes, 5 vendored elements`,
);

// ── 6. It has to actually compile ────────────────────────────────────────────
/** `tsc --noEmit`, then `next build`, in one consumer project. */
async function compile(dir, name) {
  log(`typechecking ${name}`);
  const { code, out } = await run('npx', ['--yes', 'tsc', '--noEmit'], { cwd: dir });
  if (code !== 0) {
    const errs = out.split('\n').filter((l) => l.includes('error TS'));
    // "Ours" includes the five AI Elements we VENDOR — they are files this kit
    // ships and maintains, so an error there is ours to fix, not upstream's.
    // Leaving them out of this filter is how a Base UI run reported "0 in files
    // this kit ships" while our own context.tsx was one of the failures.
    const OURS_RE = new RegExp(
      `^(components/chat|lib/|app/api|components/ai-elements/(${OURS.join('|')})\\.tsx)`,
    );
    const ours = errs.filter((l) => OURS_RE.test(l));

    // Group by file so the output names WHICH components break, not just how
    // many errors there were. On Base UI the answer is the whole point of the
    // run — "14 errors somewhere in the upstream elements" is not actionable.
    const byFile = new Map();
    for (const line of errs) {
      const file = line.match(/^([^(]+)\(/)?.[1] ?? '(unknown)';
      byFile.set(file, (byFile.get(file) ?? 0) + 1);
    }
    const summary = [...byFile.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([f, n]) => `  ${String(n).padStart(3)}  ${f}`)
      .join('\n');
    console.log(`\nType errors by file (base=${BASE}):\n${summary}\n`);
    console.log(`total ${errs.length}, ${ours.length} in files this kit ships\n`);

    if (REPORT) {
      console.log(errs.join('\n'));
      server.close();
      rmSync(WORK, { recursive: true, force: true });
      console.log(`\n✓ report complete (base=${BASE}) — measured, not asserted`);
      process.exit(0);
    }
    await die(
      `${name} does not typecheck — ${errs.length} error(s), ${ours.length} in files this kit ships`,
      errs.join('\n'),
    );
  }
  log(`building ${name}`);
  const build = await run('npx', ['--yes', 'next', 'build'], { cwd: dir });
  if (build.code !== 0) await die(`${name}: next build failed`, build.out);
}

await compile(PROJECT, 'the consumer');

// ── 7. The side panel ON ITS OWN, in a second clean project ──────────────────
// A host that wants only the docked panel installs only chat-panel. Above, the panel
// lands in a project that already has `chat` and `chat-minimal`, so a dependency it
// forgot to declare would be covered by theirs. Here nothing else is installed: the
// panel's own registryDependencies must bring the engine, the routes, the shared
// transcript and the composer, and the result must compile by itself.
const PANEL = await scaffold('panel-only');
log('installing @mastra-chat-kit/chat-panel alone');
{
  const { code, out } = await add(PANEL, 'chat-panel');
  if (code !== 0) await die('chat-panel install failed (standalone)', out);
}
{
  const need = [
    'components/chat-panel/chat-panel.tsx',
    'components/chat/composer.tsx',
    'components/chat/transcript.tsx',
    'components/chat/tool-views.tsx',
    'components/chat/chat-markdown.tsx',
    'components/chat/approval-view.tsx',
    'lib/agent-controller/use-agent-controller-chat.ts',
    'lib/mastra-proxy.ts',
    'app/api/mastra/[...path]/route.ts',
  ].filter((f) => !existsSync(join(PANEL, f)));
  // And it must not drag in the other skins.
  const extra = [
    'components/chat/agent-controller-chat.tsx',
    'components/chat-minimal/minimal-chat.tsx',
  ].filter((f) => existsSync(join(PANEL, f)));
  if (need.length || extra.length) {
    await die(
      `standalone chat-panel tree is wrong:\n  ${[
        ...need.map((f) => `missing ${f}`),
        ...extra.map((f) => `unexpected ${f} (another skin)`),
      ].join('\n  ')}`,
    );
  }
  log('standalone files OK — the panel brought its engine, routes and shared pieces');
}
await compile(PANEL, 'the panel-only project');

server.close();
rmSync(WORK, { recursive: true, force: true });
console.log(
  '\n✓ registry smoke test passed — a clean install typechecks and builds, and so does chat-panel alone',
);
