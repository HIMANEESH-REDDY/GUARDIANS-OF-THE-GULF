import { test, expect, trackPageErrors } from './fixtures';

test.describe('Maps — renderer tabs', () => {
  test('switches 3D globe, 2D map, satellite and photo tiles', async ({ page }) => {
    const errors = trackPageErrors(page);

    // The AIS page uses the full MapPanel (the overview map is compact and has no Photo tab).
    await page.goto('/?section=ais');
    const tabs = page.locator('.os-map-tabs');
    await expect(tabs).toBeVisible({ timeout: 30_000 });

    await tabs.getByRole('button', { name: '3D Globe' }).click();
    await expect(page.locator('.os-map-stage canvas').first()).toBeVisible({ timeout: 30_000 });

    await tabs.getByRole('button', { name: '2D Map' }).click();
    await expect(page.locator('canvas.map2d')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.map2d-note')).toContainText(/Illustrative offline basemap|NASA Earth Observatory/i);

    await tabs.getByRole('button', { name: 'Satellite Map' }).click();
    await expect(page.locator('.os-map-stage canvas').first()).toBeVisible({ timeout: 30_000 });

    await tabs.getByRole('button', { name: '3D Photo Tiles' }).click();
    const photoPanel = page.locator('.atlas-photo');
    await expect(photoPanel).toBeVisible({ timeout: 30_000 });
    await expect(photoPanel).toContainText(/Cesium/i);
    await expect(photoPanel).toContainText(/Restricted Cesium ion access token/i);

    await test.info().attach('map-console-errors.json', {
      body: JSON.stringify(errors.messages, null, 2),
      contentType: 'application/json',
    });
    expect(errors.messages.filter((message) => message.startsWith('pageerror:'))).toEqual([]);
  });
});
