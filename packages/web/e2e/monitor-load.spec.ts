import { expect, test } from '@playwright/test';

/**
 * The Agents page with 50 agents at once (bead mastra-chat-kit-0z6.6, load half).
 * Opt-in: MONITOR_LOAD=1. Prints frame rate, memory and update delay as JSON.
 *
 * The page is the real /monitor build. Its two inputs are fed from the test so the rate
 * is exact and nothing is billed: the thread list (50 work threads) and the status feed,
 * through a stand-in EventSource that the page uses in place of the browser's. Every
 * agent sends a new status every 2 seconds (25 updates a second in all), the rate of
 * a busy tool-calling run. The server half of the same load is
 * packages/server/tests/integration/agent-status-load.test.ts.
 */

const AGENTS = 50;
const SECONDS = 10;

test.skip(!process.env.MONITOR_LOAD, 'set MONITOR_LOAD=1 to run the load test');

test('the monitor stays smooth and usable with 50 agents updating', async ({ page }) => {
  test.setTimeout(120_000);
  const ids = Array.from({ length: AGENTS }, (_, i) => `load-${String(i).padStart(2, '0')}`);
  const now = new Date().toISOString();
  await page.route('**/api/agent-controller/threads', (route) =>
    route.fulfill({
      json: {
        threads: ids.map((id, i) => ({
          id,
          title: `Load agent ${i + 1}`,
          archived: false,
          createdAt: now,
          updatedAt: now,
          parentThreadId: 'main',
          status: 'working',
          agent: { id, name: `Load ${i + 1}` },
        })),
      },
    }),
  );
  const approvals: string[] = [];
  await page.route('**/api/mastra/**', (route) => {
    approvals.push(route.request().url());
    return route.fulfill({ json: { ok: true } });
  });

  // A stand-in EventSource: the test emits events with window.__emit.
  await page.addInitScript(() => {
    class TestEventSource extends EventTarget {
      onerror: ((e: Event) => void) | null = null;
      constructor(public url: string) {
        super();
        // The page's other feed, the knowledge map, stays silent.
        if (!url.includes('/monitor')) return;
        (window as unknown as { __source: TestEventSource }).__source = this;
      }
      close() {}
    }
    (window as unknown as { EventSource: unknown }).EventSource = TestEventSource;
    (window as unknown as { __emit: (t: string, d: unknown) => void }).__emit = (type, data) =>
      (window as unknown as { __source: EventTarget }).__source.dispatchEvent(
        new MessageEvent(type, { data: JSON.stringify(data) }),
      );
  });

  await page.goto('/monitor');
  await page.waitForFunction(() => Boolean((window as unknown as { __source?: unknown }).__source));
  await page.evaluate((list) => {
    const at = Date.now();
    (window as unknown as { __emit: (t: string, d: unknown) => void }).__emit('snapshot', {
      records: list.map((threadId, i) => ({
        resourceId: 'load',
        threadId,
        sessionId: `load::work:${threadId}`,
        status: i % 10 === 0 ? 'suspended' : 'running',
        ...(i % 10 === 0
          ? { waitingOn: 'approval', toolCallId: `call-${i}`, tool: 'getWeather' }
          : {}),
        since: at,
        toolCount: 0,
        lastSignalAt: at,
      })),
    });
  }, ids);
  // The chat is there as well.
  await expect(page.locator('[data-agent-id]')).toHaveCount(AGENTS + 1);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const heap = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics');
    return metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? 0;
  };
  const heapBefore = await heap();

  // Run the feed for SECONDS, counting frames and timing each update to the screen.
  const result = await page.evaluate(
    ({ list, seconds }) =>
      new Promise<{ frames: number; worstFrameMs: number; delays: number[] }>((resolve) => {
        const emit = (window as unknown as { __emit: (t: string, d: unknown) => void }).__emit;
        const tools = ['web_search', 'execute_command', 'read_file', 'knowledge_search'];
        const delays: number[] = [];
        let frames = 0;
        let last = performance.now();
        let worstFrameMs = 0;
        const end = performance.now() + seconds * 1000;
        const frame = (t: number) => {
          frames += 1;
          worstFrameMs = Math.max(worstFrameMs, t - last);
          last = t;
          if (t < end) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        let n = 0;
        const tick = setInterval(() => {
          // 25 updates a second: each agent every 2 seconds. Every 10th stays waiting.
          const i = n % list.length;
          n += 1;
          if (i % 10 === 0) return;
          const threadId = list[i] as string;
          const tool = tools[n % tools.length] as string;
          const sent = performance.now();
          const card = document.querySelector(`[data-agent-id="${threadId}"]`);
          if (card) {
            // The first change React commits to this agent is the update reaching the screen.
            const seen = new MutationObserver(() => {
              delays.push(performance.now() - sent);
              seen.disconnect();
            });
            seen.observe(card, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            });
            setTimeout(() => seen.disconnect(), 2000);
          }
          const at = Date.now();
          emit('status', {
            resourceId: 'load',
            threadId,
            sessionId: `load::work:${threadId}`,
            status: 'running',
            since: at,
            tool,
            toolCount: n,
            lastSignalAt: at,
          });
          if (performance.now() >= end) {
            clearInterval(tick);
            setTimeout(() => resolve({ frames, worstFrameMs, delays }), 300);
          }
        }, 40);
      }),
    { list: ids, seconds: SECONDS },
  );
  const heapAfter = await heap();

  // Still usable while updates arrive: approve a waiting agent, then go on to the next.
  const before = approvals.length;
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => approvals.length).toBeGreaterThan(before);

  const sorted = [...result.delays].sort((a, b) => a - b);
  const pct = (p: number) => Math.round(sorted[Math.floor((sorted.length - 1) * p)] ?? 0);
  const report = {
    agents: AGENTS,
    updatesPerSecond: 25,
    seconds: SECONDS,
    fps: Math.round(result.frames / SECONDS),
    worstFrameMs: Math.round(result.worstFrameMs),
    heapMB: { before: +(heapBefore / 1e6).toFixed(1), after: +(heapAfter / 1e6).toFixed(1) },
    updateDelayMs: { samples: sorted.length, p50: pct(0.5), p95: pct(0.95), max: pct(1) },
  };
  console.log(`MONITOR_LOAD ${JSON.stringify(report)}`);
  expect(report.fps).toBeGreaterThanOrEqual(30);
  expect(report.updateDelayMs.p95).toBeLessThan(250);
});
