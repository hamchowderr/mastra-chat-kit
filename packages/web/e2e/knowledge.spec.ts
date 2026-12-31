import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { covered } from './covered';

// A card opens beside the map from this size on; in a smaller window it lies over it.
test.use({ viewport: { width: 1440, height: 800 } });

/**
 * The knowledge map (/knowledge), end-to-end on AIMock: the chat opens a page while the map
 * is on screen, and the dotted line reaches it without a reload. The pages are the sample
 * folder's (packages/server/knowledge). Fixture: "Page opens: read it, then check the
 * weather" in fixtures/chat.json, which then waits on an approval, so the run stays open.
 */

async function expectNoViolations(page: Page) {
  // AxeBuilder's Page type lags this Playwright's, so the page is passed untyped.
  const results = await new AxeBuilder({ page: page as never })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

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
  await expect(line).toHaveAttribute('data-page', (await mark.getAttribute('data-mark-id')) ?? '');
  await expect(line).toHaveAttribute('data-agent', 'chat');
  await expect(mark).toHaveAccessibleName(/Read by Chat/);
  await expect(map.getByRole('navigation', { name: 'Agents' })).toContainText(
    'Reading Tool approvals',
  );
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
  await expect(page.getByRole('button', { name: /^Chat on the map/ })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectNoViolations(page);
  }
  // The same side list as the chat, with the open page marked, on both pages.
  for (const [name, path] of [
    ['Knowledge', '/knowledge'],
    ['Agents', '/monitor'],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(path);
    await expect(page.locator('a[aria-current="page"]')).toHaveText(name);
    const heading = page.getByRole('heading', { name, exact: true, level: 1 });
    const width = async () => (await heading.boundingBox())?.width ?? 0;
    expect(await width()).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Hide conversations' }).click();
    await expect.poll(width).toBeGreaterThan(40);
    await page.getByRole('button', { name: 'Show conversations' }).click();
    await expect.poll(width).toBeLessThanOrEqual(1);

    // On a phone the list opens from the same button.
    await page.setViewportSize({ width: 320, height: 640 });
    await expect.poll(width).toBeGreaterThan(40);
    await page.getByRole('button', { name: 'Show conversations' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'New chat' }).click();
    await expect(page).toHaveURL(/\/$/);
  }
  await page.goto('/knowledge');
  await expect(page.getByRole('button', { name: /^Chat on the map/ })).toBeVisible();
  const overflow = await page.evaluate(() =>
    Math.max(
      ...[document.documentElement, ...document.querySelectorAll('#panel')].map(
        (el) => el.scrollWidth - el.clientWidth,
      ),
    ),
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

for (const viewport of [
  { width: 1440, height: 800 },
  { width: 1920, height: 1080 },
]) {
  test(`the whole map fits ${viewport.width} by ${viewport.height}, and nothing covers anything`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/knowledge');
    await expect(page.locator('[data-name-of]').first()).toBeVisible();
    // Marks and names glide to their places.
    await expect.poll(() => covered(page)).toEqual([]);
    await page.getByRole('button', { name: /^Tool approvals\./ }).click();
    await expect(page.getByRole('complementary', { name: /^Page: / })).toBeVisible();
    await page.mouse.move(0, 0);
    await expect.poll(() => covered(page)).toEqual([]);
  });
}

test("a page's details link each change to its conversation, on a phone too", async ({ page }) => {
  await page.goto('/');
  const box = page.getByPlaceholder('Ask anything…');
  await box.click();
  await box.pressSequentially('Page changes: note on Tool approvals', { delay: 8 });
  await page.getByRole('button', { name: 'Submit' }).click();
  await page.getByRole('log').getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('log').getByText('Added the note to Tool approvals')).toBeVisible();

  await page.goto('/knowledge');
  await page.getByRole('button', { name: /^Tool approvals\./ }).click();
  const panel = page.getByRole('complementary', { name: 'Page: Tool approvals' });
  await expect(panel.getByRole('region', { name: 'Notes' })).toContainText('Reads never ask twice');
  const change = panel
    .getByRole('region', { name: 'Changes' })
    .getByRole('listitem')
    .filter({ hasText: 'Chat added a note' });
  await expect(change).toHaveCount(1);
  await expectNoViolations(page);

  await expect(change.getByRole('link')).toHaveAttribute('href', /#thread=/);
  await expect(panel.getByRole('region', { name: 'Who reads it' })).toBeVisible();
  await page.getByRole('button', { name: 'Close page' }).click();

  // On a phone the details open and close over the map.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: /^Tool approvals/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Tool approvals' });
  await expect(sheet.getByText('Chat added a note')).toBeVisible();
  if (process.env.KNOWLEDGE_SHOT)
    await page.screenshot({ path: `${process.env.KNOWLEDGE_SHOT}-phone.png` });
  await expectNoViolations(page);
  // Editing fits the phone as well.
  await sheet.getByRole('button', { name: 'Edit' }).click();
  await expect(sheet.getByLabel('Text of Tool approvals')).toBeFocused();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await expectNoViolations(page);
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await sheet.getByRole('button', { name: 'Close page' }).click();
  await expect(sheet).toHaveCount(0);
  await expectNoViolations(page);

  await page.getByRole('button', { name: /^Tool approvals/ }).click();
  await sheet
    .getByRole('listitem')
    .filter({ hasText: 'Chat added a note' })
    .getByRole('link')
    .click();
  await expect(page).toHaveURL(/#thread=/);
  await expect(page.getByRole('log').getByText('Added the note to Tool approvals')).toBeVisible();
});

test('a search lights up only the pages with the word, and lists related ones apart', async ({
  page,
}) => {
  await page.goto('/knowledge');
  await expect(page.getByRole('button', { name: /^Tool approvals\./ })).toBeVisible();
  const answered = page.waitForResponse((r) => r.url().includes('/knowledge/find?q='));
  await page.getByRole('searchbox').fill('approval');
  type Pages = { id: string; name: string }[];
  const { matches, related } = (await (await answered).json()) as Record<string, Pages>;
  expect(matches?.[0]?.name).toBe('Tool approvals');
  const ids = matches?.map((p) => p.id).sort();
  expect(related?.filter((p) => ids?.includes(p.id))).toEqual([]);
  const found = () =>
    page
      .locator('[data-found]')
      .evaluateAll((all) => all.map((el) => el.getAttribute('data-mark-id')).sort());
  await expect.poll(found).toEqual(ids);
  await expect(page.getByRole('list', { name: 'Pages found' }).getByRole('button')).toHaveCount(
    ids?.length ?? 0,
  );
  await expectNoViolations(page);

  const others = page.locator('[data-mark-id]:not([data-found])');
  expect(await others.count()).toBe(await page.locator('[data-dim][data-mark-id]').count());
});

test('a person edits, moves and annotates a page, and a change made meanwhile is not lost', async ({
  page,
}) => {
  await page.goto('/knowledge');
  const mark = page.getByRole('button', { name: /^Mastra memory\./ });
  const id = await mark.getAttribute('data-mark-id');
  const api = `/api/agent-controller/knowledge/pages/${id}`;
  const read = async () => (await (await page.request.get(api)).json()).page;
  const before = await read();
  await mark.click();
  const panel = page.getByRole('complementary', { name: 'Page: Mastra memory' });

  await panel.getByRole('button', { name: 'Edit' }).click();
  const text = panel.getByLabel('Text of Mastra memory');
  // The text itself, without the heading that repeats the page's name.
  const start = before.body.replace(/^# Mastra memory\n+/, '');
  await expect(text).toHaveValue(start);
  await expect(text).toHaveAccessibleDescription(/Your agents use your text the next time/);
  // As tall as its text, so nothing scrolls inside it.
  expect(await text.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(2);
  await text.fill('My own words.');
  await expectNoViolations(page);
  // Someone else saves first. The person is told without pressing anything.
  const theirs = await page.request.patch(api, {
    data: { version: before.version, body: 'Their newer words.' },
  });
  expect(theirs.ok()).toBe(true);
  await expect(panel.getByRole('alert')).toContainText('just saved a change to this page');
  await expect(text).toHaveValue('My own words.');
  await expectNoViolations(page);
  await panel.getByRole('button', { name: 'Save changes' }).click();
  const versions = ['Your version', 'The other version'].map((name) =>
    panel.getByRole('region', { name }),
  );
  await expect(versions[0]?.locator('mark') as Locator).toHaveText('My own');
  await expect(versions[1]?.locator('mark') as Locator).toHaveText('Their newer');
  await expectNoViolations(page);
  if (process.env.KNOWLEDGE_SHOT)
    await page.screenshot({ path: `${process.env.KNOWLEDGE_SHOT}-conflict.png` });
  expect((await read()).body).toBe('Their newer words.');
  await panel.getByRole('button', { name: 'Keep editing mine' }).click();
  await expect(text).toHaveValue('My own words.');
  await panel.getByRole('button', { name: 'Save changes' }).click();
  await panel.getByRole('button', { name: 'Use mine' }).click();
  await expect(panel.getByText('Saved. Your agents now use this text.')).toBeVisible();
  expect((await read()).body).toContain('My own words.');

  await panel.getByRole('button', { name: 'Move' }).click();
  await panel.getByLabel('Topic').selectOption({ label: 'Knowledge' });
  // Fades in from disabled; measured once it has.
  await expect(panel.getByRole('button', { name: 'Move page' })).toHaveCSS('opacity', '1');
  await expectNoViolations(page);
  await panel.getByRole('button', { name: 'Move page' }).click();
  await expect(panel.getByText('Moved to Knowledge.')).toBeVisible();

  await panel.getByRole('button', { name: 'Add a note' }).click();
  await panel.getByLabel('Your note').fill('Checked by hand');
  await panel.getByRole('button', { name: 'Add note' }).click();
  await expect(panel.getByRole('region', { name: 'Notes' })).toContainText(
    /Checked by hand.*A person/s,
  );
  await expect(panel.getByRole('region', { name: 'Changes' })).toContainText(
    'A person moved the page',
  );
  await panel.getByRole('button', { name: 'Delete', exact: true }).click();
  await expectNoViolations(page);
  if (process.env.KNOWLEDGE_SHOT)
    await page.screenshot({ path: `${process.env.KNOWLEDGE_SHOT}-delete.png` });
  await panel.getByRole('button', { name: 'Cancel' }).click();

  // As it was, for the other tests.
  const moved = await read();
  expect(
    (await page.request.patch(api, { data: { version: moved.version, topicId: null } })).ok(),
  ).toBe(true);
  const last = await read();
  expect(
    (await page.request.patch(api, { data: { version: last.version, body: before.body } })).ok(),
  ).toBe(true);
});
