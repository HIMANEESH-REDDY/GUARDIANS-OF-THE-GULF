import { chromium } from '@playwright/test';
const base = 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const views = ['overview', 'intake', 'archive', 'torch', 'datasets', 'historical', 'evidence', 'presentation', 'ships'];
for (const view of views) {
  const logs = [];
  const h = (m) => { if (m.type() === 'error') logs.push({ type: m.type(), text: m.text(), loc: m.location() }); };
  const hp = (e) => logs.push({ type: 'pageerror', text: e.message });
  const hr = (r) => { if (r.status() >= 400) logs.push({ type: 'http', status: r.status(), url: r.url() }); };
  page.on('console', h);
  page.on('pageerror', hp);
  page.on('response', hr);
  await page.goto(`${base}/?view=${view}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(view === 'historical' ? 4000 : 2500);
  const info = await page.evaluate(() => ({
    url: location.href,
    mains: document.querySelectorAll('main').length,
    h1: [...document.querySelectorAll('h1')].map((e) => e.textContent?.trim()),
    panels: [...document.querySelectorAll('[data-research-panel]')].map((e) => e.getAttribute('data-research-panel')),
    textLen: document.body.innerText.length,
  }));
  console.log(view, JSON.stringify({ info, logs: logs.slice(0, 15) }, null, 0));
  page.off('console', h);
  page.off('pageerror', hp);
  page.off('response', hr);
}
await browser.close();
