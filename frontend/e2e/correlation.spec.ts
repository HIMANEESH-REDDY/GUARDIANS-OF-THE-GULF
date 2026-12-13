import { test, expect, trackPageErrors, expectNoPageErrors } from './fixtures';

test.describe('Correlation — archival replay timeline', () => {
  test('opens the replay bar, plays/pauses and closes', async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.goto('/?section=correlation');
    await expect(page.locator('h1')).toContainText(/AIS[–-]SAR Correlation/i);

    const openButton = page.getByRole('button', { name: /Open SAR\+AIS Timeline/i });
    await expect(openButton).toBeVisible({ timeout: 30_000 });
    await openButton.click();

    const replayBar = page.locator('.os-replay-bar');
    await expect(replayBar).toBeVisible();
    await expect(replayBar).toContainText(/ARCHIVAL REPLAY/i);

    const playPause = replayBar.locator('button').first();
    await expect(playPause).toContainText(/Play/i);
    await playPause.click();
    await expect(playPause).toContainText(/Pause/i);
    await playPause.click();
    await expect(playPause).toContainText(/Play/i);

    await page.getByRole('button', { name: /Close Replay/i }).click();
    await expect(replayBar).toHaveCount(0);
    await expect(openButton).toBeVisible();

    expectNoPageErrors(errors);
  });
});
