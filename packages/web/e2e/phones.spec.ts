import { expect, type Page, test } from '@playwright/test';
import { expectOneScreen, openCrew, story } from './crew';

/**
 * The main screens on every phone in playwright.config.ts (PHONES), by tap: send a
 * message, open the side menu, start a group, open the Agents and Knowledge pages.
 * Nothing may scroll sideways, and no buttons in the chat box may overlap.
 */

const COMPOSER = 'Ask anything…';

/** The page is no wider than the phone. */
async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** No two buttons in the chat box's row overlap, and none leaves the box. */
async function expectChatBoxFits(page: Page) {
  const box = page.locator('[data-slot="input-group"]').last();
  const outer = await box.boundingBox();
  if (!outer) throw new Error('the chat box is not on the page');
  const buttons = [];
  for (const button of await box.locator('[data-align="block-end"]').getByRole('button').all()) {
    const b = await button.boundingBox();
    if (b) buttons.push(b);
  }
  expect(buttons.length).toBeGreaterThanOrEqual(2);
  buttons.sort((a, b) => a.x - b.x);
  let edge = outer.x;
  for (const b of buttons) {
    expect(b.x).toBeGreaterThanOrEqual(edge - 0.5);
    edge = b.x + b.width;
  }
  expect(edge).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByPlaceholder(COMPOSER)).toBeVisible();
});

test('send a message, then open Agents and Knowledge from the side menu', async ({ page }) => {
  await expectNoSidewaysScroll(page);
  await expectChatBoxFits(page);

  const box = page.getByPlaceholder(COMPOSER);
  await box.tap();
  await box.pressSequentially('Hello', { delay: 8 });
  await page.getByRole('button', { name: 'Submit' }).tap();
  await expect(page.getByRole('log').getByText(/how can i help/i)).toBeVisible();
  await expectNoSidewaysScroll(page);
  // With a chat going, the row also shows how much of the context is used.
  await expectChatBoxFits(page);

  const menu = page.getByRole('button', { name: 'Show conversations' });
  await menu.tap();
  const agents = page.getByRole('link', { name: 'Agents' });
  await expect(agents).toBeInViewport({ ratio: 1 });
  await expectNoSidewaysScroll(page);
  await agents.tap();
  await expect(page).toHaveURL(/\/monitor$/);
  await expect(story(page).getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
  await expectOneScreen(page);
  await expectNoSidewaysScroll(page);

  await page.goto('/');
  await menu.tap();
  await page.getByRole('link', { name: 'Knowledge' }).tap();
  await expect(page).toHaveURL(/\/knowledge$/);
  // A page opens over the map.
  await page.getByRole('button', { name: /^Tool approvals/ }).tap();
  await expect(page.getByRole('dialog', { name: 'Tool approvals' })).toBeInViewport();
  await expectNoSidewaysScroll(page);
});

test('start a group', async ({ page }) => {
  await page.getByRole('button', { name: 'Show conversations' }).tap();
  await page.getByRole('button', { name: 'New group' }).tap();
  const dialog = page.getByRole('dialog', { name: /group/i });
  await dialog.getByRole('button', { name: 'Reviewer', exact: true }).tap();
  await dialog.getByRole('button', { name: 'Writer', exact: true }).tap();
  await dialog.getByRole('textbox').fill('Name the spring newsletter');
  const start = dialog.getByRole('button', { name: 'Start group' });
  // The whole dialog fits the screen, down to its button.
  await expect(start).toBeInViewport({ ratio: 1 });
  await expectNoSidewaysScroll(page);
  await start.tap();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('log').getByText('Name the spring newsletter')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await expectChatBoxFits(page);
});

for (const count of [6, 200]) {
  test(`${count} agents on one screen: approve one, then open another`, async ({ page }) => {
    const { sent } = await openCrew(page, count);
    await expectOneScreen(page);
    await story(page).getByRole('button', { name: 'Approve' }).tap();
    await expect.poll(() => sent.filter((s) => s.url.endsWith('/tool-approval')).length).toBe(1);
    await expect(story(page).getByText('Approved')).toBeVisible();
    // The chat stays one tap away.
    await expect(story(page).getByRole('link', { name: /^Plan the week of / })).toHaveCount(1);
    await expectOneScreen(page);
    const row = page.getByRole('list', { name: 'Agents' });
    const chat = row.getByRole('button', { name: /^Chat, / });
    await chat.scrollIntoViewIfNeeded();
    await chat.tap();
    await expect(story(page).getByRole('heading', { name: 'Chat' })).toBeInViewport();
    await expectOneScreen(page);
  });
}
