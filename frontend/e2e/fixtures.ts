import { test as base, expect, type Page } from '@playwright/test';

/**
 * Shared test fixture.
 *
 * The app has no favicon; the browser logs a 404 console error for it. Stubbing
 * that request keeps assertions focused on application runtime errors without
 * changing app source.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.route('**/favicon.ico', (route) =>
      route.fulfill({ status: 204, contentType: 'image/x-icon', body: '' }),
    );
    await use(page);
  },
});

export { expect };

export interface PageErrorLog {
  messages: string[];
}

/** Collect console errors and uncaught page errors, ignoring favicon noise. */
export function trackPageErrors(page: Page): PageErrorLog {
  const messages: string[] = [];

  page.on('pageerror', (error) => {
    messages.push(`pageerror: ${error.message}`);
  });

  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    const location = message.location().url;
    if (location.includes('favicon.ico') || text.includes('favicon.ico')) return;
    if (text.includes('net::ERR_ABORTED')) return;
    messages.push(`console: ${text}${location ? ` (${location})` : ''}`);
  });

  return { messages };
}

export function expectNoPageErrors(log: PageErrorLog): void {
  expect(
    log.messages,
    `Unexpected browser console/page errors:\n${log.messages.join('\n')}`,
  ).toEqual([]);
}

/** Give asynchronous page effects a moment to surface console/page errors. */
export async function settle(page: Page, ms = 1_000): Promise<void> {
  await page.waitForTimeout(ms);
}
