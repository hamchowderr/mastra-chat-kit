import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';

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
  await expect(line).toHaveAttribute('data-page', (await mark.getAttribute('data-page-id')) ?? '');
  await expect(mark).toHaveAttribute('data-ring', 'Today');
  await expect(map.getByText(/Chat has Tool approvals open now/)).toBeVisible();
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
    await expectNoViolations(page);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the controls share one row, wrap on a phone, and names cover no mark and no other name', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/knowledge');
  const controls = [
    page.getByRole('searchbox', { name: 'Find a page' }),
    page.getByRole('button', { name: 'Filter' }),
    page.getByRole('button', { name: 'Circle' }),
    page.getByRole('button', { name: 'Links' }),
  ];
  const middles = () =>
    Promise.all(
      controls.map(async (control) => {
        const box = await control.boundingBox();
        return box ? Math.round(box.y + box.height / 2) : 0;
      }),
    );
  await expect(controls[0]).toBeVisible();
  const row = await middles();
  expect(Math.max(...row) - Math.min(...row)).toBeLessThanOrEqual(2);

  // Measured as drawn, with the real font.
  await expect(page.locator('[data-name-of]').first()).toBeVisible();
  const covered = () =>
    page.evaluate(() => {
      const inked = [...document.querySelectorAll('[data-name-of]')].map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        const id = el.getAttribute('data-name-of');
        // The line's height without the space above and below the letters.
        return { id, left, right, top: top + 3, bottom: bottom - 3 };
      });
      const marks = [...document.querySelectorAll('svg [data-page-id], svg [data-thread-id]')].map(
        (el) => el.firstElementChild?.getBoundingClientRect() ?? new DOMRect(),
      );
      const names = inked.filter((a, i) =>
        inked
          .slice(i + 1)
          .some(
            (b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
          ),
      );
      const onMarks = inked.filter((a) =>
        marks.some(({ x, y, width }) => {
          const [cx, cy] = [x + width / 2, y + width / 2];
          const dx = cx - Math.min(a.right, Math.max(a.left, cx));
          const dy = cy - Math.min(a.bottom, Math.max(a.top, cy));
          return Math.hypot(dx, dy) < width / 2 - 2;
        }),
      );
      return [...names, ...onMarks].map(({ id }) => id);
    });
  for (const view of ['Circle', 'Links']) {
    await page.getByRole('button', { name: view }).click();
    // Marks and names glide to their places.
    await expect.poll(covered).toEqual([]);
  }

  await page.setViewportSize({ width: 390, height: 800 });
  const wrapped = await middles();
  expect(Math.max(...wrapped) - Math.min(...wrapped)).toBeGreaterThan(20);
});

test("a page's details link each change to its conversation; on a phone it opens on Groups", async ({
  page,
}) => {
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

  // The conversation has a mark of its own, which can be turned off.
  const talk = page.getByRole('link', {
    name: /^Conversation: .*Chat changed Tool approvals/,
  });
  await expect(talk).toHaveCount(1);
  const href = await change.getByRole('link').getAttribute('href');
  await expect(talk).toHaveAttribute('href', href ?? '');
  await page.getByRole('button', { name: 'Close page' }).click();
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByLabel('Show your conversations').uncheck();
  await expectNoViolations(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filter (1)' })).toBeVisible();
  await expect(talk).toHaveCount(0);

  // On a phone: Groups first, and the details open and close over it.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Groups' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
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

test('a question lights up the pages the search returns, and Links moves a page to the middle', async ({
  page,
}) => {
  await page.goto('/knowledge');
  await expect(page.getByRole('button', { name: /^Tool approvals\./ })).toBeVisible();
  const answered = page.waitForResponse((r) => r.url().includes('/knowledge/search?q='));
  await page.getByRole('searchbox').fill('When does a tool ask for approval?');
  const { hits } = (await (await answered).json()) as { hits: { pageId: string }[] };
  const expected = [...new Set(hits.map((h) => h.pageId))].sort();
  expect(expected.length).toBeGreaterThan(0);
  const found = () =>
    page
      .locator('[data-found]')
      .evaluateAll((all) => all.map((el) => el.getAttribute('data-page-id')).sort());
  await expect.poll(found).toEqual(expected);
  await expectNoViolations(page);

  await page.getByRole('button', { name: 'Groups' }).click();
  expect(await found()).toEqual(expected);
  await expectNoViolations(page);

  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'Links' }).click();
  const drawing = page.getByRole('group', { name: /^Pages linked with/ });
  const other = drawing.getByRole('button').nth(1);
  const name = (await other.getAttribute('aria-label'))?.split('.')[0];
  await other.click();
  await expect(page.getByRole('group', { name: `Pages linked with ${name}` })).toBeVisible();
  await expectNoViolations(page);
});

test('a person edits, moves and annotates a page, and a change made meanwhile is not lost', async ({
  page,
}) => {
  await page.goto('/knowledge');
  const mark = page.getByRole('button', { name: /^Mastra memory\./ });
  const id = await mark.getAttribute('data-page-id');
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
