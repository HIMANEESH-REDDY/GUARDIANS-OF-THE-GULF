import { chromium } from '@playwright/test';

const base = 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error') logs.push({ type: 'console', text: m.text(), loc: m.location() }); });
page.on('pageerror', (e) => logs.push({ type: 'pageerror', text: e.message }));
page.on('response', async (r) => { if (r.status() >= 400) logs.push({ type: `http${r.status()}`, url: r.url() }); });

await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
console.log('overview errors', JSON.stringify(logs, null, 2));

// maps on AIS full panel
await page.goto(`${base}/?section=ais`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3000);
console.log('map tab buttons', await page.locator('.os-map-tabs button').allTextContents());
for (const tab of ['3D Globe', '2D Map', 'Satellite Map', '3D Photo Tiles']) {
  await page.locator('.os-map-tabs button', { hasText: tab }).first().click();
  await page.waitForTimeout(1200);
  console.log(tab, {
    canvas: await page.locator('.os-map-stage canvas').count(),
    photo: await page.locator('.atlas-photo').count(),
    text: (await page.locator('.os-map-stage').innerText()).slice(0, 400),
  });
}

// mobile widths
for (const section of ['overview', 'intelligence', 'ais', 'sar', 'correlation', 'alerts', 'quality']) {
  await page.setViewportSize({ width: 390, height: 844 });
  const url = section === 'overview' ? base : `${base}/?section=${section}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const m = await page.evaluate(() => ({
    docW: document.documentElement.scrollWidth,
    bodyW: document.body.scrollWidth,
    innerW: window.innerWidth,
    menuBtn: !!document.querySelector('.os-mobile-menu-btn') && getComputedStyle(document.querySelector('.os-mobile-menu-btn')).display !== 'none',
    main: document.querySelectorAll('main').length,
  }));
  console.log('mobile', section, m);
}
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2000);
await page.locator('.os-mobile-menu-btn').click();
await page.waitForTimeout(300);
console.log('menu open', await page.locator('.os-sidebar').getAttribute('class'));
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
console.log('menu after Esc', await page.locator('.os-sidebar').getAttribute('class'));

// skip link
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(base, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2000);
console.log('skip links', await page.locator('a[href^="#"]').allTextContents());
let order = [];
for (let i = 0; i < 8; i++) {
  await page.keyboard.press('Tab');
  order.push(await page.evaluate(() => {
    const a = document.activeElement;
    return { tag: a?.tagName, text: a?.textContent?.trim().slice(0, 40), cls: a?.className, outline: a ? getComputedStyle(a).outline : null };
  }));
}
console.log('tab order', JSON.stringify(order, null, 0));

await browser.close();
