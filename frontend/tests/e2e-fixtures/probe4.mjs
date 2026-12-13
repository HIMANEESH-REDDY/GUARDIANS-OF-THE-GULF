import { chromium } from '@playwright/test';

const base = 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));

await page.goto(`${base}/?section=ais`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
const feed = page.locator('select[aria-label="AIS data feed"]');
for (const value of ['backend', 'live', 'demo', 'backend']) {
  await feed.selectOption(value);
  await page.waitForTimeout(6000);
  const count = await page.locator('table tbody tr').count();
  const status = await page.locator('.os-header-status').innerText().catch(() => '');
  const loading = await page.getByText('Loading AIS vessel feed').count();
  const errBanner = await page.locator('.os-error-banner').allTextContents();
  console.log(value, { count, status: status.replace(/\n/g, ' | '), loading, errBanner });
}
console.log('errors', errs);
await browser.close();
