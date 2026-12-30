import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * The knowledge map (/knowledge), end-to-end on AIMock: the chat opens a page while the map
 * is on screen, and the dotted line reaches it without a reload. The pages are the sample
 * folder's (packages/server/knowledge). Fixture: "Page opens: read it, then check the
 * weather" in fixtures/chat.json, which then waits on an approval, so the run stays open.
 */

test('the dotted line follows the page an agent opens, live, until its run ends', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const chat = await context.newPage();
  await chat.goto('/');
  const map = await context.newPage();
  await map.goto('/knowledge');
  const mark = map.getByRole('button', { name: /^Tool approvals\./ });
  await expect(mark).toBeVisible();
  const line = map.getByTestId('open-line');
  await expect(line).toHaveCount(0);
  // Lost if the page reloads.
  await map.evaluate(() => {
    (window as { stayed?: boolean }).stayed = true;
  });

  const box = chat.getByPlaceholder('Ask anything…');
  await box.click();
  await box.pressSequentially('Page opens: read it, then check the weather', { delay: 8 });
  await chat.getByRole('button', { name: 'Submit' }).click();
  const approve = chat.getByRole('log').getByRole('button', { name: /^Approve/ });
  await approve.click();

  // The page was read; the run now waits on the weather.
  await expect(line).toHaveAttribute('data-page', (await mark.getAttribute('data-page-id')) ?? '');
  await expect(mark).toHaveAttribute('data-ring', 'Today');
  await expect(map.getByText(/Chat has “Tool approvals” open now/)).toBeVisible();
  if (process.env.KNOWLEDGE_SHOT) await map.screenshot({ path: process.env.KNOWLEDGE_SHOT });

  await approve.click();
  await expect(chat.getByRole('log').getByText('Read the page and checked')).toBeVisible();
  await expect(line).toHaveCount(0);
  expect(await map.evaluate(() => (window as { stayed?: boolean }).stayed)).toBe(true);
  await context.close();
});

test('the sidebar links to the map, which has no axe violations and fits a phone', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Knowledge' }).click();
  await expect(page).toHaveURL(/\/knowledge$/);
  await expect(page.getByRole('group', { name: 'Pages around Chat' })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    // AxeBuilder's Page type lags this Playwright's, so the page is passed untyped.
    const results = await new AxeBuilder({ page: page as never })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
