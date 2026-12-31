import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { expectOneScreen, openCrew, story } from './crew';

/**
 * The Agents page with few and with many agents (bead mastra-chat-kit-m7r.19): one screen, one
 * row, one open story. The phones have the same in phones.spec.ts.
 */

for (const count of [6, 12, 40, 200]) {
  test(`${count} agents fit one screen, and the one that waits is answered with one click`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 860 });
    const { sent, names } = await openCrew(page, count);
    await expect(page.locator('[data-counts]')).toContainText(`of ${count} working`);
    // One that waits is open.
    await expect(story(page).getByRole('heading', { level: 2 })).toHaveText(names[3] as string);
    await expect(story(page).getByRole('button', { name: 'Needs you', exact: true })).toBeVisible();
    await expectOneScreen(page);
    for (const size of [
      { width: 1280, height: 680 },
      { width: 820, height: 1000 },
      { width: 1440, height: 860 },
    ]) {
      await page.setViewportSize(size);
      await expectOneScreen(page);
    }
    // Each part of the story fits as well.
    await story(page).getByRole('button', { name: 'Earlier', exact: true }).click();
    await expect(story(page).getByRole('link', { name: /^Last week in/ })).toBeVisible();
    await expectOneScreen(page);
    await story(page).getByRole('button', { name: 'Needs you', exact: true }).click();
    await story(page).getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => sent.filter((s) => s.url.endsWith('/tool-approval')).length).toBe(1);
    await story(page)
      .getByRole('button', { name: `Next: ${names[4]}` })
      .click();
    await expect(story(page).getByRole('button', { name: 'Approve' })).toBeVisible();
    await expectOneScreen(page);

    // The last one in the row is one key away, and any one by its name.
    const row = page.getByRole('list', { name: 'Agents' });
    await row.locator('[tabindex="0"]').focus();
    await page.keyboard.press('End');
    await expect(row.getByRole('button').last()).toBeFocused();
    await expect(row.getByRole('button').last()).toBeInViewport({ ratio: 1 });
    const last = names.at(-1) as string;
    await page.getByRole('searchbox', { name: 'Find an agent' }).fill(last);
    await page.keyboard.press('Enter');
    await expect(story(page).getByRole('heading', { level: 2 })).toHaveText(last);
  });
}

test('with 200 agents it has no axe violations, in light and dark', async ({ page }) => {
  await openCrew(page, 200);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const results = await new AxeBuilder({ page: page as never })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});

test('a story moves on by itself, but not under the mouse, paused or with less motion', async ({
  page,
}) => {
  const { names } = await openCrew(page, 12);
  const clocks = () =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => (a as CSSAnimation).animationName === 'story-run')
        .map((a) => a.playState),
    );
  const working = names[0] as string;
  await page.getByRole('button', { name: new RegExp(`^${working}, `) }).click();
  await page.mouse.move(5, 5);
  await expect(story(page).getByRole('button', { name: 'Now', exact: true })).toHaveAttribute(
    'aria-current',
  );
  expect(await clocks()).toEqual(['running']);
  await story(page).hover();
  await expect.poll(clocks).toEqual(['paused']);
  await page.mouse.move(5, 5);
  // The keyboard on something in the story holds it too.
  await page.keyboard.press('Tab');
  await expect.poll(clocks).toEqual(['paused']);
  await page.getByRole('searchbox').click();
  await expect.poll(clocks).toEqual(['running']);

  const pause = page.getByRole('button', { name: 'Pause motion' });
  const moving = () =>
    page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  await pause.click();
  await expect.poll(moving).toBe(0);
  await pause.click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(moving).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.mouse.move(5, 5);
  // After its 6 seconds the next part is open.
  await expect(story(page).getByRole('button', { name: 'Earlier', exact: true })).toHaveAttribute(
    'aria-current',
    'step',
    { timeout: 10_000 },
  );
});
