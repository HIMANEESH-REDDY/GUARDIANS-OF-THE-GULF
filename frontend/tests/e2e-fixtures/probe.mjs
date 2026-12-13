import { chromium } from '@playwright/test';

const base = 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push({ type: m.type(), text: m.text() }); });
page.on('pageerror', (e) => logs.push({ type: 'pageerror', text: e.message }));
page.on('requestfailed', (r) => logs.push({ type: 'requestfailed', text: `${r.url()} :: ${r.failure()?.errorText}` }));

const sections = ['overview', 'ais', 'sar', 'quality', 'correlation', 'intelligence', 'alerts'];
for (const section of sections) {
  logs.length = 0;
  const url = section === 'overview' ? base : `${base}/?section=${section}`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const info = await page.evaluate(() => ({
    url: location.href,
    mains: document.querySelectorAll('main').length,
    h1: [...document.querySelectorAll('h1')].map((e) => e.textContent?.trim()),
    h2: [...document.querySelectorAll('h2')].slice(0, 8).map((e) => e.textContent?.trim()),
    title: document.title,
    bodyScrollW: document.body.scrollWidth,
    innerW: window.innerWidth,
    textLen: document.body.innerText.length,
  }));
  console.log(JSON.stringify({ section, info, logs: logs.slice(0, 20) }, null, 0));
}

// feed select options
await page.goto(`${base}/?section=ais`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
console.log('feed options', await page.locator('select[aria-label="AIS data feed"] option').allTextContents());
console.log('feed value', await page.locator('select[aria-label="AIS data feed"]').inputValue());
console.log('status text', await page.locator('.os-header-status').innerText());
console.log('rows', await page.locator('table tbody tr').count());
console.log('tables', await page.locator('table').count());
console.log('map tabs', await page.locator('.os-map-tabs button').allTextContents());
console.log('map stage classes', await page.locator('.os-map-stage > *').count());

// intelligence
await page.goto(`${base}/?section=intelligence`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3500);
console.log('intel error', await page.locator('.intel-error').allTextContents());
console.log('intel answer', await page.locator('.intel-answer').count());
console.log('intel buttons', await page.locator('.intel-actions button').allTextContents());
console.log('intel chips', await page.locator('.intel-chip').allTextContents());
console.log('intel report', await page.locator('.intel-report').count());

// correlation replay
await page.goto(`${base}/?section=correlation`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3000);
console.log('open timeline buttons', await page.getByRole('button', { name: /Open SAR\+AIS Timeline/ }).count());
if (await page.getByRole('button', { name: /Open SAR\+AIS Timeline/ }).count()) {
  await page.getByRole('button', { name: /Open SAR\+AIS Timeline/ }).click();
  await page.waitForTimeout(300);
  console.log('replay bar', await page.locator('.os-replay-bar').count());
  console.log('replay buttons', await page.locator('.os-replay-bar button').allTextContents());
}

// maps
await page.goto(`${base}/?section=overview`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(3000);
console.log('map tab buttons overview', await page.locator('.os-map-tabs button').allTextContents());
for (const tab of ['3D Globe', '2D Map', 'Satellite Map', '3D Photo Tiles']) {
  await page.locator('.os-map-tabs button', { hasText: tab }).first().click();
  await page.waitForTimeout(1500);
  console.log(tab, {
    canvas: await page.locator('.os-map-stage canvas').count(),
    photo: await page.locator('.atlas-photo').count(),
    text: (await page.locator('.os-map-stage').innerText()).slice(0, 300),
  });
}

// mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${base}/?section=overview`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
console.log('mobile', await page.evaluate(() => ({
  scrollW: document.documentElement.scrollWidth,
  bodyW: document.body.scrollWidth,
  innerW: window.innerWidth,
  menuBtnVisible: !!document.querySelector('.os-mobile-menu-btn') && getComputedStyle(document.querySelector('.os-mobile-menu-btn')).display !== 'none',
})));
await page.locator('.os-mobile-menu-btn').click();
await page.waitForTimeout(300);
console.log('menu open class', await page.locator('.os-sidebar').getAttribute('class'));

await browser.close();
