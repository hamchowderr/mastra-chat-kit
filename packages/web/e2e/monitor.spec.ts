import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { expectOneScreen, story } from './crew';

/**
 * The Agents page (/monitor), end-to-end on AIMock: a chat parks on an approval, its story
 * opens on it, and approving, declining or stopping from there reaches the run. Fixtures: fixtures/chat.json (getWeather asks for approval first).
 */

const COMPOSER = 'Ask anything…';

/** MONITOR_VIDEO=<dir> records the approve test (the pull request's screen recording). */
const recording = process.env.MONITOR_VIDEO
  ? { recordVideo: { dir: process.env.MONITOR_VIDEO, size: { width: 1280, height: 800 } } }
  : {};

async function startWeatherTurn(page: Page) {
  await page.goto('/');
  const box = page.getByPlaceholder(COMPOSER);
  await expect(box).toBeVisible();
  await box.click();
  await box.pressSequentially("What's the weather in Los Angeles?", { delay: 8 });
  await page.getByRole('button', { name: 'Submit' }).click();
  // The chat's own card shows the run is parked on the approval.
  await expect(page.getByRole('log').getByRole('alert')).toBeVisible();
}

/** The open story opens on what waits on the person. */
async function expectWaiting(monitor: Page) {
  await expect(story(monitor).getByRole('img', { name: 'Waiting on you' })).toBeVisible();
}

test('approve from the monitor: the agent waits, is approved there, and finishes', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    ...recording,
  });
  const chat = await context.newPage();
  await startWeatherTurn(chat);

  const monitor = await context.newPage();
  await monitor.goto('/monitor');
  // What needs the person is counted first.
  await expect(monitor.locator('[data-counts]')).toHaveText(/^1 waiting on you/);
  await expectWaiting(monitor);
  await story(monitor).getByRole('button', { name: 'Approve' }).click();
  await expect(chat.getByRole('log').getByText(/los angeles looks clear/i)).toBeVisible();
  await expect(story(monitor).getByRole('img', { name: 'Done' })).toBeVisible();
  await context.close();
});

test('decline and stop work from the monitor', async ({ browser }) => {
  const context = await browser.newContext();
  const chat = await context.newPage();
  const monitor = await context.newPage();

  await startWeatherTurn(chat);
  await monitor.goto('/monitor');
  await expectWaiting(monitor);
  await story(monitor).getByRole('button', { name: 'Decline' }).click();
  await expect(story(monitor).getByRole('img', { name: 'Waiting on you' })).toHaveCount(0);

  await startWeatherTurn(chat);
  await monitor.reload();
  await expectWaiting(monitor);
  await story(monitor).getByRole('button', { name: 'Stop' }).click();
  await expect(story(monitor).getByRole('img', { name: 'Stopped' })).toBeVisible();
  await context.close();
});

test('Open goes to the thread', async ({ browser }) => {
  const context = await browser.newContext();
  const chat = await context.newPage();
  await startWeatherTurn(chat);
  const monitor = await context.newPage();
  await monitor.goto('/monitor');
  await expectWaiting(monitor);
  // Leave nothing parked for the next test, then open the finished thread.
  await story(monitor).getByRole('button', { name: 'Approve' }).click();
  await expect(story(monitor).getByRole('img', { name: 'Done' })).toBeVisible();
  await story(monitor).getByRole('link', { name: 'Open chat' }).click();
  await expect(monitor).toHaveURL(/#thread=/);
  await expect(monitor.getByRole('log').getByText(/los angeles looks clear/i)).toBeVisible();
  await context.close();
});

test('keyboard and screen reader: hear the wait, reach Approve by Tab, approve with Enter', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const chat = await context.newPage();
  await startWeatherTurn(chat);
  const monitor = await context.newPage();
  await monitor.goto('/monitor');
  await expectWaiting(monitor);
  // A screen reader hears the wait from the polite live region, without focus moving.
  await expect(monitor.getByRole('status')).toContainText('Waiting on you');
  // The story says what it asks, in words, not by color alone.
  await expect(story(monitor)).toContainText(/Needs your OK for/);
  await expect(story(monitor)).toContainText(/Los Angeles/i);
  // The page with an agent waiting has no axe violations either.
  const results = await new AxeBuilder({ page: monitor as never })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);

  // Keyboard only: past the side list, then Tab until Approve has focus, then Enter.
  await monitor.locator('body').focus();
  await monitor.keyboard.press('Tab');
  await expect(monitor.getByRole('link', { name: 'Skip the side list' })).toBeFocused();
  await monitor.keyboard.press('Enter');
  let reached = '';
  for (let i = 0; i < 15 && reached !== 'Approve'; i += 1) {
    await monitor.keyboard.press('Tab');
    reached = await monitor.evaluate(() => document.activeElement?.textContent ?? '');
  }
  expect(reached).toBe('Approve');
  // The focused control shows a visible focus ring.
  const outline = await monitor.evaluate(
    () => getComputedStyle(document.activeElement as Element).outlineStyle,
  );
  expect(outline).not.toBe('none');
  await monitor.keyboard.press('Enter');
  await expect(chat.getByRole('log').getByText(/los angeles looks clear/i)).toBeVisible();
  await expect(story(monitor).getByRole('img', { name: 'Done' })).toBeVisible();
  await context.close();
});

test('the page has no axe violations, works on a phone and at 400% zoom', async ({ page }) => {
  await page.goto('/monitor');
  await expect(page.getByRole('heading', { name: 'Agents' })).toBeVisible();
  // AxeBuilder's Page type lags this Playwright's, so the page is passed untyped.
  const results = await new AxeBuilder({ page: page as never })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);

  // 400% zoom of a 1280px window is a 320px-wide layout: nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = await page.evaluate(() =>
    Math.max(
      ...[document.documentElement, ...document.querySelectorAll('#panel')].map(
        (el) => el.scrollWidth - el.clientWidth,
      ),
    ),
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // Every button is at least 24 by 24 pixels.
  for (const button of await page.getByRole('button').all()) {
    const box = await button.boundingBox();
    if (box) {
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
  }
});

test("a long title and the agent's name both show in full", async ({ page }) => {
  const title = 'Name the spring newsletter for every customer in the northwest region';
  await page.goto('/');
  await page.getByRole('button', { name: 'New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Reviewer', exact: true }).click();
  await dialog.getByRole('button', { name: 'Writer', exact: true }).click();
  await dialog.getByRole('textbox').fill(title);
  await dialog.getByRole('button', { name: 'Start group' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/monitor');
  const name = story(page).getByRole('heading', { level: 2 });
  // The group is with the agent that spoke last, and the other one may have older groups.
  const sheet = story(page).locator('[data-sheet]').getByText(title.slice(0, 40)).first();
  await expect(page.getByText(/^0 of \d+ working$/)).toBeVisible();
  await expect(async () => {
    for (const agent of ['Reviewer', 'Writer']) {
      await page.getByRole('button', { name: new RegExp(`^${agent}, `) }).click();
      await expect(name).toHaveText(agent);
      if (await sheet.isVisible()) return;
    }
    throw new Error('neither agent has the group');
  }).toPass();
  const cut = (el: Element) => el.scrollWidth > el.clientWidth;
  for (const width of [1280, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(name).toBeInViewport({ ratio: 1 });
    // The whole title is on the sheet, on as many lines as it takes.
    await expect(sheet).toBeVisible();
    expect(await sheet.evaluate(cut)).toBe(false);
    await expectOneScreen(page);
  }
});
