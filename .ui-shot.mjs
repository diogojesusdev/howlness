import { chromium } from '@playwright/test';
import fs from 'node:fs';

const outDir = '.tmp-shots';
fs.mkdirSync(outDir, { recursive: true });
const url = process.env.SHOT_URL ?? 'http://localhost:1420/';

const executablePath = process.env.SHOT_CHROME ?? 'C:\\Users\\dijes\\AppData\\Local\\ms-playwright\\chromium-1228\\chrome-win64\\chrome.exe';
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1480, height: 940 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(String(error)));

await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.hl-app', { timeout: 20000 }).catch(() => undefined);
await page.waitForTimeout(3000);
await page.screenshot({ path: `${outDir}/01-harness.png` });

const steps = (process.env.SHOT_STEPS ?? '').split(';').filter(Boolean);
let index = 2;
for (const step of steps) {
  const [action, ...rest] = step.split('|');
  const arg = rest.join('|');
  if (action === 'click') await page.click(arg, { timeout: 5000 }).catch((error) => errors.push(`click ${arg}: ${error.message}`));
  if (action === 'wait') await page.waitForTimeout(Number(arg));
  if (action === 'shot') await page.screenshot({ path: `${outDir}/${String(index++).padStart(2, '0')}-${arg}.png` });
  if (action === 'hover') await page.hover(arg, { timeout: 5000 }).catch(() => undefined);
}

console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'no console errors');
await browser.close();
