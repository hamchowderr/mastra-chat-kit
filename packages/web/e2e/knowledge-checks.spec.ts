import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { startOf } from '../tests/agent-controller/map-start';

// A card opens beside the map from this size on; in a smaller window it lies over it.
test.use({ viewport: { width: 1440, height: 800 } });

/**
 * The knowledge map for everyone (bead mastra-chat-kit-m7r.8): all of it by keyboard alone,
 * clean in axe, with enough contrast in light and dark, and still when motion is reduced.
 */

async function expectNoViolations(page: Page) {
  // AxeBuilder's Page type lags this Playwright's, so the page is passed untyped.
  const results = await new AxeBuilder({ page: page as never })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

/** The drawing's lines under 3:1 and texts under 4.5:1. axe checks neither inside an SVG. */
const lowContrast = (page: Page) =>
  page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (color: string): Rgba => {
      if (!pen) throw new Error('no canvas');
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = color;
      pen.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 0] = pen.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const light = (rgb: number[]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const back = rgba(getComputedStyle(document.body).backgroundColor);
    const ratio = (color: string, opacity: number) => {
      const [r, g, b, a] = rgba(color);
      const seen = [r, g, b].map((v, i) => v * a * opacity + (back[i] ?? 0) * (1 - a * opacity));
      const [hi = 0, lo = 0] = [light(seen), light(back)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const low: string[] = [];
    let checked = 0;
    const check = (el: Element, paint: string) => {
      const got = ratio(paint, 1);
      checked += 1;
      if (got < 3) low.push(`${el.outerHTML.slice(0, 80)} ${got.toFixed(2)}`);
    };
    // Shares in an agent's color; the gray of the others says only "not this one".
    for (const el of document.querySelectorAll('[data-share]:not([class*="zinc"])')) {
      check(el, getComputedStyle(el).color);
    }
    const lines = '[data-mark-id] .stroke-zinc-500, [data-testid$="-line"], [data-link]';
    for (const el of document.querySelectorAll(lines)) check(el, getComputedStyle(el).stroke);
    for (const el of document.querySelectorAll('main svg text, main svg tspan')) {
      if (el.childElementCount) continue;
      const got = ratio(getComputedStyle(el).fill, 1);
      checked += 1;
      if (got < 4.5) low.push(`${el.textContent} ${got.toFixed(2)}`);
    }
    return { low, checked };
  });

test('the map works by keyboard alone, and every mark and text stands out', async ({ page }) => {
  await page.goto('/knowledge');
  await expect(page.locator('[data-mark-id]').first()).toBeVisible();
  /** Tab until `selector` has the focus. */
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate((s) => document.activeElement?.matches(s), selector)) return;
    }
    throw new Error(`Tab never reached ${selector}`);
  };
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '');
  const tabToText = async (text: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      if (text.test(await focused())) return;
    }
    throw new Error(`Tab never reached ${text}`);
  };
  const standOut = async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoViolations(page);
      const { low, checked } = await lowContrast(page);
      expect(low).toEqual([]);
      const marks = await page.locator('[data-mark-id]').count();
      expect(marks).toBeGreaterThan(0);
      expect(checked).toBeGreaterThanOrEqual(marks);
    }
  };
  await standOut();

  /** From anywhere to the start of the page, past however many conversations there are. */
  const skipSideList = async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabTo('a[href="#panel"]');
    await page.keyboard.press('Enter');
  };
  // Pick an agent on the map, then everyone again in the list.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip the side list' })).toBeFocused();
  await page.keyboard.press('Enter');
  await tabTo('[data-unit-id]');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const agent = page.locator('[data-unit-id][aria-pressed="true"]');
  await expect(agent).toHaveCount(1);
  await standOut();
  const everyone = page
    .getByRole('navigation', { name: 'Agents' })
    .getByRole('button', { name: /Everyone/ });
  await skipSideList();
  await tabToText(/^\d+Everyone/);
  await page.keyboard.press('Enter');
  await expect(everyone).toHaveAttribute('aria-pressed', 'true');
  await expect(agent).toHaveCount(0);

  // Reach a page and open it; then edit, save and close.
  await tabTo('[data-mark-id]');
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-mark-id'))).toBe(
    true,
  );
  await page.keyboard.press('Enter');
  const panel = page.getByRole('complementary', { name: /^Page: / });
  await expect(panel.getByRole('button', { name: 'Edit' })).toBeVisible();
  await standOut();
  await tabToText(/^Edit$/);
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('textbox')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Typed.');
  await tabToText(/^Save changes$/);
  await page.keyboard.press('Enter');
  await expect(panel.getByText(/^Saved\./)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Edit' })).toBeFocused();
  await skipSideList();
  await tabTo('[aria-label="Close page"]');
  await page.keyboard.press('Enter');
  await expect(panel).toHaveCount(0);

  // Dimmed marks too, while a question is asked.
  await page.getByRole('searchbox').fill('approval');
  await expect(page.locator('[data-found]').first()).toBeVisible();
  expect((await lowContrast(page)).low).toEqual([]);
});

test('an agent’s pages by time and the table have no axe violations, and stand out', async ({
  page,
}) => {
  // Made up, as nobody has read a page yet when this test runs alone.
  const pages = Array.from({ length: 24 }, (_, i) => ({
    id: `p${i}`,
    name: `Page ${i + 1}`,
    topicId: `p${i % 4}`,
    createdAt: 1,
    updatedAt: 1,
    updatedBy: 'agent:chat',
    notes: 0,
    opens: Object.fromEntries(
      ['chat', 'code', 'research']
        .slice(0, (i % 3) + 1)
        .map((id) => [id, { count: i + 1, last: Date.now() - i * 24 * 3_600_000 }]),
    ),
  }));
  const start = JSON.stringify({ ...startOf(pages), heartbeatMs: 60_000 });
  await page.route('**/api/agent-controller/knowledge/feed', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: `event: snapshot\ndata: ${start}\n\n`,
    }),
  );
  await page.goto('/knowledge');
  await expect(page.locator('[data-mark-id]').first()).toBeVisible();
  const both = async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoViolations(page);
      expect((await lowContrast(page)).low).toEqual([]);
    }
  };
  // The first is Everyone.
  await page.getByRole('navigation', { name: 'Agents' }).getByRole('button').nth(1).click();
  await page.getByRole('button', { name: 'See when it read them' }).click();
  await expect(page.getByText('Last 24 hours')).toBeVisible();
  await both();

  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const table = page.getByRole('table');
  await table.getByRole('rowheader').getByRole('button').first().click();
  await expect(table.getByRole('button', { expanded: true })).toHaveCount(1);
  // Every cell is named by a row header and a column header.
  const columns = await table.getByRole('columnheader').count();
  for (const row of (await table.getByRole('row').all()).slice(1)) {
    await expect(row.getByRole('rowheader')).toHaveCount(1);
  }
  await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveCount(columns - 1);
  await both();
});

test('nothing on the map moves when the system asks for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/knowledge');
  const marks = page.locator('[data-mark-id]');
  await expect(marks.first()).toBeVisible();
  const moving = () =>
    page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  await expect.poll(moving).toBe(0);
  await page.getByRole('button', { name: /^Research on the map/ }).click();
  expect(await moving()).toBe(0);
  expect(
    await marks.evaluateAll((all) => all.map((el) => getComputedStyle(el).transitionProperty)),
  ).toEqual(Array(await marks.count()).fill('none'));
});
