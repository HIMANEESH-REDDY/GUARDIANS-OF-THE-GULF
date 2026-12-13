import { test, expect, trackPageErrors, expectNoPageErrors, settle } from './fixtures';
import { NAV_SECTIONS, sectionUrl } from './constants';

test.describe('Smoke — every main section loads', () => {
  for (const section of NAV_SECTIONS) {
    test(`${section.id} shows <main>, h1 and no page/console errors`, async ({ page }) => {
      const errors = trackPageErrors(page);

      await page.goto(sectionUrl(section.id));
      await expect(page.locator('main#os-main-content')).toBeVisible();
      await expect(page.locator('h1')).toContainText(section.h1);
      await expect(page.locator('main#os-main-content')).not.toBeEmpty();

      // Allow asynchronous feed/API effects to finish before asserting.
      await settle(page, 2_000);
      expectNoPageErrors(errors);
    });
  }
});
