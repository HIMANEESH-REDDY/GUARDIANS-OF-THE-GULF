import { test, expect, trackPageErrors, expectNoPageErrors, settle } from './fixtures';

/**
 * The real demo pipeline calls the optional LLM provider, whose configured
 * fallback timeout can exceed two minutes. To keep the test honest but not
 * spend that time twice, the automatic first request is failed fast; the test
 * then presses "Run demo pipeline" and waits for the real backend response.
 */
test.describe('Intelligence — demo pipeline', () => {
  test.describe.configure({ timeout: 300_000, retries: 0 });

  test('runs the demo pipeline and renders a cited assessment', async ({ page }) => {
    let allowRealPipeline = false;

    await page.route('**/api/intelligence/demo', (route) =>
      allowRealPipeline ? route.continue() : route.abort('failed'),
    );
    await page.route('**/api/intelligence/capabilities', (route) =>
      allowRealPipeline ? route.continue() : route.abort('failed'),
    );

    await page.goto('/?section=intelligence');

    const runButton = page.getByRole('button', { name: /Run demo pipeline/i });
    await expect(runButton).toBeVisible();
    await expect(runButton).toBeEnabled({ timeout: 30_000 });

    // Start collecting only for the real run so the synthetic initial abort is not counted.
    const errors = trackPageErrors(page);
    allowRealPipeline = true;
    await runButton.click();

    await expect(page.locator('.intel-answer')).toBeVisible({ timeout: 210_000 });
    await expect(page.locator('.intel-answer h3')).toHaveText(/Assessment/i);
    await expect(page.locator('.intel-mode')).toHaveText(/LLM cited|rules fallback/i);

    // Evidence references/citations rendered as visible citation chips.
    await expect(page.locator('.intel-ref').first()).toBeVisible();
    expect(await page.locator('.intel-ref').count()).toBeGreaterThan(0);

    await expect(page.locator('.intel-stats')).toBeVisible();
    await expect(page.locator('.intel-error')).toHaveCount(0);
    await expect(page.locator('.intel-answer')).not.toBeEmpty();

    await settle(page, 500);
    expectNoPageErrors(errors);
  });
});
