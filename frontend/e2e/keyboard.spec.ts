import { test, expect, trackPageErrors, expectNoPageErrors, settle } from './fixtures';

test.describe('Keyboard navigation', () => {
  test('skip link exists, is first tab stop, and nav receives visible focus', async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto('/');

    const skipLink = page.locator('.os-skip-link');
    await expect(skipLink).toBeAttached();
    await expect(skipLink).toHaveAttribute('href', '#os-main-content');
    await expect(page.locator('#os-main-content')).toBeAttached();

    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport();

    // Activating the skip link targets main content.
    await page.keyboard.press('Enter');
    await expect.poll(async () => page.evaluate(() => window.location.hash)).toBe('#os-main-content');
    await expect(page.locator('#os-main-content')).toBeVisible();

    // Reload and tab again: skip link, then the first sidebar nav button.
    await page.goto('/');
    await page.keyboard.press('Tab');
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Tab');

    const activeNavItem = page.locator('.os-nav-item:focus');
    await expect(activeNavItem).toBeFocused({ timeout: 5_000 });

    const focusStyle = await activeNavItem.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    });
    expect(focusStyle.outlineStyle).not.toBe('none');
    expect(parseFloat(focusStyle.outlineWidth)).toBeGreaterThanOrEqual(2);

    await settle(page, 500);
    expectNoPageErrors(errors);
  });
});
