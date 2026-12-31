import type { Page } from '@playwright/test';

/** What lies over something else on the map, or outside the screen. Measured as drawn. */
export const covered = (page: Page) =>
  page.evaluate(() => {
    const boxes = (selector: string) =>
      [...document.querySelectorAll(selector)].map((el) => {
        const { left, right, top, bottom } = el.getBoundingClientRect();
        return { what: el.textContent || el.getAttribute('aria-label'), left, right, top, bottom };
      });
    // A line's height without the space above and below the letters.
    const names = boxes('[data-name-of], [data-agent-name]').map((n) => ({
      ...n,
      top: n.top + 3,
      bottom: n.bottom - 3,
    }));
    const round = (el: Element) => {
      const { x, y, width } = el.getBoundingClientRect();
      const name = el.closest('button')?.getAttribute('aria-label');
      return { what: name, x: x + width / 2, y: y + width / 2, r: width / 2 };
    };
    // A page's first circle is 2 larger than the page.
    const pages = [...document.querySelectorAll('[data-mark-id] svg')].flatMap((el) =>
      el.firstElementChild ? [{ ...round(el.firstElementChild) }] : [],
    );
    for (const p of pages) p.r -= 2;
    const agents = [...document.querySelectorAll('[data-unit-id]')].map(round);
    for (const a of agents) a.r -= 6;
    const bad: string[] = [];
    const marks = [...pages, ...agents];
    marks.forEach((a, i) => {
      for (const b of marks.slice(i + 1)) {
        if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r) bad.push(`${a.what} on ${b.what}`);
      }
      for (const n of names) {
        const dx = a.x - Math.min(n.right, Math.max(n.left, a.x));
        const dy = a.y - Math.min(n.bottom, Math.max(n.top, a.y));
        if (Math.hypot(dx, dy) < a.r - 1) bad.push(`${n.what} on ${a.what}`);
      }
      const out = a.x - a.r < 0 || a.x + a.r > innerWidth || a.y - a.r < 0;
      if (out || a.y + a.r > innerHeight) bad.push(`${a.what} is off the screen`);
    });
    names.forEach((a, i) => {
      for (const b of names.slice(i + 1)) {
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
          bad.push(`${a.what} on ${b.what}`);
        }
      }
      if (a.left < 0 || a.right > innerWidth || a.bottom > innerHeight) {
        bad.push(`${a.what} is off the screen`);
      }
    });
    const { scrollHeight, scrollWidth, clientHeight, clientWidth } = document.documentElement;
    if (scrollHeight > clientHeight || scrollWidth > clientWidth) bad.push('the page scrolls');
    return bad;
  });
