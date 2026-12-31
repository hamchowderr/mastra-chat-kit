import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * The agent monitor (/monitor), end-to-end on AIMock: a chat parks on an approval, the
 * monitor shows it waiting at the top, and approving, declining or stopping from the card
 * reaches the run. Fixtures: fixtures/chat.json (getWeather asks for approval first).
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

/** The first card on the monitor, which is always the one waiting on the person. */
function firstCard(monitor: Page) {
  return monitor.locator('li[data-thread-id]').first();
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
  // The header counts what needs the user first.
  await expect(monitor.getByText(/^1 needs you/)).toBeVisible();
  const card = firstCard(monitor);
  await expect(card.getByRole('img', { name: 'Waiting on you' })).toBeVisible();

  await card.getByRole('button', { name: /^Approve, / }).click();
  await expect(chat.getByRole('log').getByText(/los angeles looks clear/i)).toBeVisible();
  await expect(monitor.getByRole('img', { name: 'Done' }).first()).toBeVisible();
  await context.close();
});

test('decline and stop work from the monitor', async ({ browser }) => {
  const context = await browser.newContext();
  const chat = await context.newPage();
  const monitor = await context.newPage();

  await startWeatherTurn(chat);
  await monitor.goto('/monitor');
  await expect(firstCard(monitor).getByRole('img', { name: 'Waiting on you' })).toBeVisible();
  await firstCard(monitor)
    .getByRole('button', { name: /^Decline, / })
    .click();
  await expect(monitor.getByRole('img', { name: 'Waiting on you' })).toHaveCount(0);

  await startWeatherTurn(chat);
  await expect(firstCard(monitor).getByRole('img', { name: 'Waiting on you' })).toBeVisible();
  await firstCard(monitor)
    .getByRole('button', { name: /^Stop, / })
    .click();
  await expect(firstCard(monitor).getByRole('img', { name: 'Stopped' })).toBeVisible();
  await context.close();
});

test('Open goes to the thread', async ({ browser }) => {
  const context = await browser.newContext();
  const chat = await context.newPage();
  await startWeatherTurn(chat);
  const monitor = await context.newPage();
  await monitor.goto('/monitor');
  await expect(firstCard(monitor).getByRole('img', { name: 'Waiting on you' })).toBeVisible();
  // Follow this agent's card by its thread: it moves down once it no longer waits.
  const id = await firstCard(monitor).getAttribute('data-thread-id');
  const card = monitor.locator(`li[data-thread-id="${id}"]`);
  // Leave nothing parked for the next test, then open the finished thread.
  await card.getByRole('button', { name: /^Approve, / }).click();
  await expect(card.getByRole('img', { name: 'Done' })).toBeVisible();
  await card.getByRole('link', { name: /^Open, / }).click();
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
  const card = firstCard(monitor);
  await expect(card.getByRole('img', { name: 'Waiting on you' })).toBeVisible();
  // A screen reader hears the wait from the polite live region, without focus moving.
  await expect(monitor.getByRole('status')).toContainText('Waiting on you');
  // The row says what it asks, in words, not by color alone.
  await expect(card).toContainText(/Needs your OK for .*Los Angeles/i);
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
  for (let i = 0; i < 15 && !reached.startsWith('Approve, '); i += 1) {
    await monitor.keyboard.press('Tab');
    reached = await monitor.evaluate(
      () => document.activeElement?.getAttribute('aria-label') ?? '',
    );
  }
  expect(reached).toMatch(/^Approve, /);
  // The focused control shows a visible focus ring.
  const outline = await monitor.evaluate(
    () => getComputedStyle(document.activeElement as Element).outlineStyle,
  );
  expect(outline).not.toBe('none');
  await monitor.keyboard.press('Enter');
  await expect(chat.getByRole('log').getByText(/los angeles looks clear/i)).toBeVisible();
  await expect(monitor.getByRole('img', { name: 'Done' }).first()).toBeVisible();
  await context.close();
});

test('the monitor has no axe violations, works on a phone and at 400% zoom', async ({ page }) => {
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

test("a long title gives way to the agent's name", async ({ page }) => {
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
  const card = page
    .locator('li[data-thread-id]')
    .filter({ hasText: title.slice(0, 40) })
    .first();
  await expect(card).toBeVisible();
  const cut = (el: Element) => el.scrollWidth > el.clientWidth;
  for (const width of [1280, 700, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const name = card.getByText(/^(Reviewer|Writer)$/).first();
    await expect(name).toBeVisible();
    expect(await name.evaluate(cut)).toBe(false);
    const shown = card.getByText(title.slice(0, 40)).first();
    // The title keeps its line, shortened where it doesn't fit.
    expect((await shown.boundingBox())?.width).toBeGreaterThan(100);
    if (width <= 390) expect(await shown.evaluate(cut)).toBe(true);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }
});
