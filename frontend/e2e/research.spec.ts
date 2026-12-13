import { test, expect, trackPageErrors, expectNoPageErrors, settle } from './fixtures';
import { RESEARCH_VIEWS } from './constants';

test.describe('Research — every ?view= module renders', () => {
  for (const view of RESEARCH_VIEWS) {
    test(`view=${view} renders without console errors`, async ({ page }) => {
      const errors = trackPageErrors(page);

      await page.goto(`/?view=${view}`);
      const panel = page.locator(`[data-research-panel="${view}"]`);
      await expect(panel).toBeVisible();
      await expect(panel).not.toBeEmpty();
      await settle(page, 1_500);

      expectNoPageErrors(errors);
    });
  }
});
