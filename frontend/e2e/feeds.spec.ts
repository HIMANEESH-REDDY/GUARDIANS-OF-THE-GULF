import { test, expect, trackPageErrors } from './fixtures';

test.describe('AIS feeds — backend, live and demo', () => {
  test('switching feeds keeps a stable vessel table and changes data/status', async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.goto('/?section=ais');
    const feed = page.locator('select[aria-label="AIS data feed"]');
    await expect(feed).toBeVisible();
    await expect(page.locator('table')).toBeVisible({ timeout: 30_000 });

    const optionValues = await feed.locator('option').evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value),
    );
    expect(optionValues).toContain('live');
    expect(optionValues).toContain('demo');

    const status = page.locator('.os-header-status');
    const rows = page.locator('table tbody tr');

    const initialRows = await rows.count();
    expect(initialRows).toBeGreaterThan(0);
    const initialStatus = await status.innerText();

    // Live AIS (Open Waters).
    await feed.selectOption('live');
    await expect(feed).toHaveValue('live');
    await expect(page.locator('.os-ais-workspace')).toBeVisible();
    await expect
      .poll(async () => status.innerText(), { timeout: 30_000 })
      .toMatch(/AIS · LIVE|AIS · DELAYED|UNAVAILABLE|OFFLINE|CONNECTING/);
    await expect.poll(async () => rows.count(), { timeout: 30_000 }).toBeGreaterThan(0);
    const liveRows = await rows.count();
    const liveStatus = await status.innerText();

    // Demo fixtures.
    await feed.selectOption('demo');
    await expect(feed).toHaveValue('demo');
    await expect.poll(async () => status.innerText(), { timeout: 30_000 }).toMatch(/DEMO/i);
    await expect.poll(async () => rows.count(), { timeout: 30_000 }).toBeGreaterThan(0);
    const demoRows = await rows.count();
    const demoStatus = await status.innerText();

    // Backend feed is only offered when VITE_MARITIME_API_URL is configured.
    let backendRows: number | null = null;
    if (optionValues.includes('backend')) {
      await feed.selectOption('backend');
      await expect(feed).toHaveValue('backend');
      await expect.poll(async () => rows.count(), { timeout: 30_000 }).toBeGreaterThan(0);
      backendRows = await rows.count();
    }

    // A change of feed must be observable in either the row count or the status label.
    const changed =
      liveRows !== initialRows ||
      demoRows !== liveRows ||
      (backendRows !== null && backendRows !== demoRows) ||
      liveStatus !== initialStatus ||
      demoStatus !== liveStatus;
    expect(changed, 'feed switch produced no visible data or status change').toBe(true);

    await test.info().attach('feed-console-errors.json', {
      body: JSON.stringify(errors.messages, null, 2),
      contentType: 'application/json',
    });

    // Third-party live-AIS track 400s are external; uncaught page errors are not acceptable.
    expect(errors.messages.filter((message) => message.startsWith('pageerror:'))).toEqual([]);
  });
});
