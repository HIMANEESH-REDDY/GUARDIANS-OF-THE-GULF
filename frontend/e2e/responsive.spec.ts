import { test, expect } from './fixtures';

const RESPONSIVE_SECTIONS = ['overview', 'intelligence', 'ais', 'sar', 'correlation', 'alerts'] as const;

test.describe('Responsive — 390×844', () => {
  for (const section of RESPONSIVE_SECTIONS) {
    test(`${section} has no horizontal overflow`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(section === 'overview' ? '/' : `/?section=${section}`);
      await expect(page.locator('main#os-main-content')).toBeVisible();
      await page.waitForTimeout(1_500);

      const overflow = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        bodyWidth: document.body.scrollWidth,
        viewportWidth: window.innerWidth,
      }));

      expect(
        overflow.documentWidth,
        `document scrollWidth (${overflow.documentWidth}) exceeds viewport (${overflow.viewportWidth})`,
      ).toBeLessThanOrEqual(overflow.viewportWidth + 1);
      expect(
        overflow.bodyWidth,
        `body scrollWidth (${overflow.bodyWidth}) exceeds viewport (${overflow.viewportWidth})`,
      ).toBeLessThanOrEqual(overflow.viewportWidth + 1);
    });
  }

  test('mobile menu opens and closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const menuButton = page.getByRole('button', { name: /Open navigation menu/i });
    const sidebar = page.locator('.os-sidebar');

    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(sidebar).toHaveClass(/is-open/);
    await expect(page.locator('.os-sidebar-backdrop')).toBeVisible();

    // Close by tapping the backdrop.
    await page.locator('.os-sidebar-backdrop').click({ position: { x: 320, y: 400 } });
    await expect(sidebar).not.toHaveClass(/is-open/);

    // Reopen and close by choosing a section.
    await menuButton.click();
    await expect(sidebar).toHaveClass(/is-open/);
    await sidebar.locator('.os-nav-item').filter({ hasText: /AIS Monitoring/i }).click();
    await expect(sidebar).not.toHaveClass(/is-open/);
    await expect(page).toHaveURL(/section=ais/);
    await expect(page.locator('h1')).toContainText(/AIS Monitoring/i);
  });
});
