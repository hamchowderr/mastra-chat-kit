import { expect, type Locator, test } from '@playwright/test';

/**
 * Full chat flow, end-to-end and AIMock-backed: real browser → Next web →
 * Mastra server → AIMock fixtures (fixtures/chat.json), no LLM spend.
 *
 * Each test starts on a fresh page load, which mints a new thread. Semantic recall
 * still injects messages from earlier threads, so the fixtures match on
 * hasToolResult (current turn only), not turn counts. Message assertions are scoped to the conversation `log`
 * (not the whole page) because the persistent history sidebar accumulates titles
 * from earlier turns and would otherwise match.
 */

const COMPOSER = 'Ask anything…';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByPlaceholder(COMPOSER)).toBeVisible();
});

/** The active conversation transcript (role=log), excluding the history sidebar. */
function convo(page: import('@playwright/test').Page) {
  return page.getByRole('log');
}

/**
 * Type a message into the composer and submit. Real keystrokes (pressSequentially)
 * so React's controlled `text` state updates and enables Submit — `fill()` sets
 * the DOM value without the change the PromptInput needs.
 */
async function send(page: import('@playwright/test').Page, text: string) {
  const box = page.getByPlaceholder(COMPOSER);
  await box.click();
  await box.pressSequentially(text, { delay: 8 });
  const submit = page.getByRole('button', { name: 'Submit' });
  await expect(submit).toBeEnabled();
  await submit.click();
}

test('streams a text answer to a greeting', async ({ page }) => {
  await send(page, 'Hello');
  await expect(convo(page).getByText(/how can i help/i)).toBeVisible();
});

test('talks to a specialist directly, and the chat stays with it', async ({ page }) => {
  // The server's specialists show as a "Talk to" choice on a new chat.
  await page.getByRole('button', { name: 'Writer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Talk to Writer' })).toBeVisible();
  // The Plan toggle belongs to the main chat only.
  await expect(page.getByRole('button', { name: /plan/i })).toHaveCount(0);
  await send(page, 'Hello');
  await expect(convo(page).getByText(/how can i help/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /plan/i })).toHaveCount(0);
  // The chat is listed with who it is with, and opening it again keeps it with Writer.
  const listed = page.getByRole('button', { name: /Writer$/ }).first();
  await expect(listed).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.getByRole('button', { name: 'Plan' })).toBeVisible();
  await listed.click();
  await expect(convo(page).getByText(/how can i help/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /plan/i })).toHaveCount(0);
});

test('runs a group thread: each named member replies, labelled with its name', async ({ page }) => {
  await send(page, 'Start a group with Writer and Reviewer to name the spring newsletter.');
  await expect(convo(page).getByText('Started a group with Writer and Reviewer.')).toBeVisible();
  // Open the group thread from the conversation list, where it is tagged as a group.
  const listed = page.getByRole('button', { name: 'Name the spring newsletter Group' }).first();
  // Its tag has the face of each member.
  await expect(listed.locator('svg')).toHaveCount(2);
  await listed.click();
  await expect(page.getByText('My pick is Spring Bloom.')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("I'd keep Spring Bloom", { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  const log = convo(page);
  await expect(log.getByText('Writer', { exact: true })).toBeVisible();
  const reviewer = log.getByText('Reviewer', { exact: true });
  await expect(reviewer).toBeVisible();
  // The Copy row shows on hover and leaves no empty space between replies: it fits the gap.
  const first = log.getByText('My pick is Spring Bloom.');
  const bottom = async (l: Locator) => {
    const box = await l.boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0);
  };
  const nextTop = (await reviewer.boundingBox())?.y ?? 0;
  expect(nextTop - (await bottom(first))).toBeLessThanOrEqual(40);
  await first.hover();
  const copy = log.getByRole('button', { name: 'Copy' }).first();
  await expect(copy.locator('..')).toHaveCSS('opacity', '1');
  expect(await bottom(copy)).toBeLessThanOrEqual(nextTop + 1);
});

test('sets up a group from the New group button', async ({ page }) => {
  await page.getByRole('button', { name: 'New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Writer', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reviewer', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Writer · lead' })).toBeVisible();
  await dialog.getByRole('textbox').fill('@Writer @Reviewer Name the spring newsletter.');
  await dialog.getByRole('button', { name: 'Start group' }).click();
  await expect(dialog).toBeHidden();
  const log = convo(page);
  await expect(log.getByText('My pick is Spring Bloom.')).toBeVisible({ timeout: 30_000 });
  await expect(log.getByText("I'd keep Spring Bloom", { exact: false })).toBeVisible({
    timeout: 30_000,
  });
  await expect(log.getByText('Reviewer', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Name the spring newsletter. Group' }).first(),
  ).toBeVisible();
});

test('shows group replies made before the page was listening', async ({ page }) => {
  // The stream opens after both members have replied.
  await page.route(/\/stream\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  await page.getByRole('button', { name: 'New group' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Writer', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reviewer', exact: true }).click();
  await dialog.getByRole('textbox').fill('@Writer @Reviewer Name the spring newsletter.');
  await dialog.getByRole('button', { name: 'Start group' }).click();
  const log = convo(page);
  await expect(log.getByText('My pick is Spring Bloom.')).toHaveCount(1);
  await expect(log.getByText("I'd keep Spring Bloom", { exact: false })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
});

/**
 * The controller gates every tool behind approval, so a tool turn parks on a
 * Confirmation card until someone decides. Assert the card, approve, and let the
 * run finish — a run left parked leaks its pending tool call into the next test.
 */
async function approveTool(page: import('@playwright/test').Page, tool: string) {
  // The default card names the tool in words (approval-view.tsx humanizeToolName):
  // getWeather → "Get weather?", knowledge_search → "Knowledge search?".
  const words = tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_\-.]+/)
    .map((w) => w.toLowerCase())
    .join(' ');
  const card = convo(page)
    .getByRole('alert')
    .filter({ hasText: `${words[0]?.toUpperCase()}${words.slice(1)}?` });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Approve' }).click();
}

test('gates getWeather behind approval, then answers from the tool', async ({ page }) => {
  await send(page, "What's the weather in Los Angeles?");
  // The tool call renders (the <Tool> element surfaces the tool name)...
  await expect(convo(page).getByRole('button', { name: /getWeather/ })).toBeVisible();
  await approveTool(page, 'getWeather');
  // ...and after approval the model's grounded follow-up answer streams in.
  await expect(convo(page).getByText(/los angeles looks clear/i)).toBeVisible();
});

test('reasons, searches Knowledge on approval, and answers from the synced page', async ({
  page,
}) => {
  await send(page, 'How do I use Mastra memory?');
  await expect(convo(page).getByRole('button', { name: /knowledge_search/ })).toBeVisible();
  await approveTool(page, 'knowledge_search');
  // The real search found the page synced from packages/server/knowledge/memory.md.
  await expect(convo(page).getByText(/Used \d+ sources/)).toBeVisible();
  await expect(convo(page).getByText(/"Mastra memory" page/)).toBeVisible();
});

test('saves the finished chat to the history sidebar', async ({ page }) => {
  await send(page, 'Hello');
  await expect(convo(page).getByText(/how can i help/i)).toBeVisible();
  // The finished conversation is persisted and now appears as an entry in the
  // left history rail, titled from its first turn (under AIMock the auto-title is
  // the assistant's greeting, which contains "how can I help"). `.first()`
  // tolerates other threads created earlier in the same run.
  await expect(
    page
      .getByRole('complementary')
      .getByRole('button', { name: /how can i help/i })
      .first(),
  ).toBeVisible();
});

// MUST stay last: the server keeps one Session for the whole run, and an
// "Always allow" grant lasts for that session, so any later test that uses a
// read tool would no longer see its approval card.
test('always allow read tools: the next read tool runs without asking', async ({ page }) => {
  await send(page, "What's the weather in Los Angeles?");
  const card = convo(page).getByRole('alert').filter({ hasText: 'Get weather?' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Always allow read tools' }).click();
  await expect(convo(page).getByText(/los angeles looks clear/i)).toBeVisible();

  // Same tool again: it runs and answers with no approval card this time.
  await send(page, "What's the weather in Los Angeles?");
  await expect(convo(page).getByText(/los angeles looks clear/i)).toHaveCount(2);
  await expect(convo(page).getByRole('alert').filter({ hasText: 'Get weather?' })).toHaveCount(0);
});

test('the chat box buttons fit on a phone, and keep their words on a computer', async ({
  page,
}) => {
  const box = page.locator('[data-slot="input-group"]').last();
  const row = box.locator('[data-align="block-end"]');
  /** No two buttons in the row overlap, and none leaves the box. */
  const fits = async () => {
    const outer = await box.boundingBox();
    const buttons = [];
    for (const button of await row.getByRole('button').all()) {
      const b = await button.boundingBox();
      if (b) buttons.push(b);
    }
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    buttons.sort((a, b) => a.x - b.x);
    let edge = outer?.x ?? 0;
    for (const b of buttons) {
      expect(b.x).toBeGreaterThanOrEqual(edge - 0.5);
      expect(b.width).toBeGreaterThanOrEqual(24);
      edge = b.x + b.width;
    }
    expect(edge).toBeLessThanOrEqual((outer?.x ?? 0) + (outer?.width ?? 0));
  };
  const word = row.getByText('Search', { exact: true });
  const model = row.getByText(/^Sonnet/);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await fits();
    // Icon only, still named for a screen reader.
    await expect(row.getByRole('button', { name: 'Search' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Plan' })).toBeVisible();
    await expect(row.getByRole('button', { name: /Sonnet/ })).toBeVisible();
    // A phone has room for the model's name.
    if (width === 390) expect((await model.boundingBox())?.width).toBeGreaterThan(40);
    expect((await word.boundingBox())?.width).toBeLessThanOrEqual(1);
  }
  // With a chat going the row also has the share of the context used.
  await send(page, 'Hello there');
  await expect(convo(page).getByText(/how can i help/i)).toBeVisible();
  await expect(row.getByText(/%$/)).toBeAttached();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await fits();
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await fits();
  expect((await word.boundingBox())?.width).toBeGreaterThan(20);
});
