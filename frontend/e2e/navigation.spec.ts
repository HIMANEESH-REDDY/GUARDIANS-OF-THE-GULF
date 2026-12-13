import { test, expect } from './fixtures';
import { NAV_SECTIONS, expectedSearch } from './constants';

test.describe('Navigation — sidebar switches sections without reload', () => {
  test('each nav item updates the section URL and keeps the same document', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toContainText(/Command Centre/i);

    // A marker on window survives client-side navigation but not a page reload.
    await page.evaluate(() => {
      (window as unknown as { __e2eDocumentMarker: string }).__e2eDocumentMarker = 'still-here';
    });

    for (const section of NAV_SECTIONS) {
      const navItem = page.locator('.os-nav-item').filter({ hasText: section.label });
      await expect(navItem).toBeVisible();
      await navItem.click();

      await expect(page.locator('h1')).toContainText(section.h1);
      await expect(page).toHaveURL(new RegExp(`${expectedSearch(section.id).replace(/[?]/g, '\\?')}$`));

      const marker = await page.evaluate(
        () => (window as unknown as { __e2eDocumentMarker?: string }).__e2eDocumentMarker,
      );
      expect(marker, 'navigation must not trigger a full page reload').toBe('still-here');
    }
  });
});
