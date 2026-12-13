import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const base = 'http://localhost:5173';
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const targets = [
  ['overview', base],
  ['intelligence', `${base}/?section=intelligence`],
  ['correlation', `${base}/?section=correlation`],
  ['alerts', `${base}/?section=alerts`],
  ['quality', `${base}/?section=quality`],
  ['research-overview', `${base}/?view=overview`],
];
for (const [name, url] of targets) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(name === 'intelligence' ? 2500 : 4000);
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const v = res.violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, help: x.help, targets: x.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
  console.log(name, JSON.stringify(v, null, 0));
}
await browser.close();
