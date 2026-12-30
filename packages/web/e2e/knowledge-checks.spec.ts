import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

/**
 * The knowledge map for everyone (bead mastra-chat-kit-m7r.8): every view by keyboard alone,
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
    const lines =
      '[data-page-id] [stroke="currentColor"], [data-thread-id] path, [data-testid="open-line"], [data-link]';
    for (const el of document.querySelectorAll(lines)) {
      const { stroke, strokeOpacity } = getComputedStyle(el);
      const got = ratio(stroke, Number(strokeOpacity));
      checked += 1;
      if (got < 3) low.push(`${el.outerHTML.slice(0, 80)} ${got.toFixed(2)}`);
    }
    for (const el of document.querySelectorAll('main svg text, main svg tspan')) {
      if (el.childElementCount) continue;
      const got = ratio(getComputedStyle(el).fill, 1);
      checked += 1;
      if (got < 4.5) low.push(`${el.textContent} ${got.toFixed(2)}`);
    }
    return { low, checked };
  });

test('every view works by keyboard alone, and every mark and text stands out', async ({ page }) => {
  await page.goto('/knowledge');
  await expect(page.getByRole('group', { name: 'Pages around Chat' })).toBeVisible();
  /** Tab until `name` has the focus. */
  const tabTo = async (name: RegExp) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const label = await page.evaluate(() => {
        const el = document.activeElement;
        return el?.getAttribute('aria-label') ?? el?.textContent ?? '';
      });
      if (name.test(label)) return;
    }
    throw new Error(`Tab never reached ${name}`);
  };

  for (const view of ['Circle', 'Groups', 'Links']) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tabTo(new RegExp(`^${view}$`));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: view })).toHaveAttribute('aria-pressed', 'true');

    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectNoViolations(page);
      const { low, checked } = await lowContrast(page);
      expect(low).toEqual([]);
      // Every mark at least, and in a drawing its name too.
      const marks = await page.locator('[data-page-id]').count();
      expect(marks).toBeGreaterThan(0);
      expect(checked).toBeGreaterThanOrEqual(view === 'Groups' ? marks : 2 * marks);
    }

    // Reach a page, open it, and close it again.
    await tabTo(/^(Tool approvals|Knowledge|Mastra memory|Mastra AgentController|guides)/);
    if (view !== 'Groups') await page.keyboard.press('ArrowRight');
    const onPage = await page.evaluate(() => document.activeElement?.hasAttribute('data-page-id'));
    expect(onPage).toBe(true);
    await page.keyboard.press('Enter');
    const panel = page.getByRole('complementary');
    await expect(panel.getByRole('button', { name: 'Edit' })).toBeVisible();
    if (view === 'Circle') {
      // Edit, save and close with the keyboard, too.
      await tabTo(/^Edit$/);
      await page.keyboard.press('Enter');
      await expect(panel.getByRole('textbox')).toBeFocused();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(' Typed.');
      await tabTo(/^Save changes$/);
      await page.keyboard.press('Enter');
      await expect(panel.getByText(/^Saved\./)).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Edit' })).toBeFocused();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    }
    await tabTo(/^Close page$/);
    await page.keyboard.press('Enter');
    await expect(panel).toHaveCount(0);
  }

  // Dimmed marks too, while a question is asked.
  await page.getByRole('button', { name: 'Circle' }).click();
  await page.getByRole('searchbox').fill('approval');
  await expect(page.locator('[data-found]').first()).toBeVisible();
  expect((await lowContrast(page)).low).toEqual([]);
});

test('nothing on the map moves when the system asks for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/knowledge');
  const marks = page.locator('[data-page-id]');
  await expect(marks.first()).toBeVisible();
  const moving = () =>
    page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
  await expect.poll(moving).toBe(0);
  await page.getByRole('button', { name: 'Research' }).click();
  expect(await moving()).toBe(0);
  expect(
    await marks.evaluateAll((all) => all.map((el) => getComputedStyle(el).transitionProperty)),
  ).toEqual(Array(await marks.count()).fill('none'));
});
