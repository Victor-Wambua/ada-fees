/**
 * Opens the deployed demo in a fresh browser context at 320, 390, 768 and 1440 px (no stored service worker, so an old
 * build cannot be served), and checks the core path with no console errors and no failed requests. Payments use the offline
 * simulator, and both gateway hosts are blocked, so nothing is sent to any gateway.
 * Run: `ADA_URL=https://victor-wambua.github.io/ada-fees npm run live-check`. Writes docs/measurements/LIVE.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = (process.env.ADA_URL ?? 'https://victor-wambua.github.io/ada-fees').replace(/\/$/, '');
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
const browser = await chromium.launch(launchOptions);
mkdirSync('docs/screenshots/live', { recursive: true });
const rows: string[] = [];
let failures = 0;

for (const width of [320, 390, 768, 1440]) {
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 800 : 900 },
    serviceWorkers: 'block',
  });
  const problems: string[] = [];
  const hosts = new Set<string>();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    hosts.add(url.host);
    if (url.host.endsWith('workers.dev')) return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.url()}`));
  const steps: string[] = [];
  try {
    await page.goto(`${BASE}/`, { waitUntil: 'load' });
    await page.getByRole('heading', { level: 1, name: 'School fees, matched to the right child' }).waitFor();
    steps.push('home');
    await page.screenshot({ path: `docs/screenshots/live/home-${width}.png` });
    await page.goto(`${BASE}/#/pay`);
    await page.getByRole('button', { name: 'Fill in the sample family' }).click();
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await page.getByRole('heading', { level: 1, name: /^Fees for / }).waitFor({ timeout: 60_000 });
    await page.getByLabel('Offline simulator').check();
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await page.getByRole('heading', { name: 'Payment received' }).waitFor({ timeout: 30_000 });
    steps.push('parent pays (simulator)');
    await page.screenshot({ path: `docs/screenshots/live/parent-paid-${width}.png` });
    await page.goto(`${BASE}/#/office/signin`);
    await page.getByRole('button', { name: /Fill in the Bursar/ }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out' }).waitFor({ timeout: 60_000 });
    await page.getByText('Balanced').waitFor();
    steps.push('office overview, books balanced');
    await page.screenshot({ path: `docs/screenshots/live/office-${width}.png` });
    const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    if (o.s > o.w) problems.push(`sideways scroll ${o.s} > ${o.w}`);
    const build = await page.evaluate(() =>
      [...document.scripts]
        .map((s) => s.src)
        .filter((s) => /assets\//.test(s))
        .join(' '),
    );
    steps.push(`build ${build.replace(/.*assets\//, '').slice(0, 24)}`);
  } catch (e) {
    problems.push(`step failed after [${steps.join(', ')}]: ${(e as Error).message.split('\n')[0]}`);
  }
  if (problems.length) failures++;
  rows.push(
    `| ${width} | ${steps.join('; ')} | ${[...hosts].sort().join(', ')} | ${problems.length ? problems.join(' ; ') : 'none'} |`,
  );
  await context.close();
}
await browser.close();
const md = [
  '# Live check',
  '',
  `Run by \`npm run live-check\` against ${BASE}/ in a fresh Chromium context per width (no service worker, no stored data). Gateway hosts blocked; payments used the offline simulator.`,
  '',
  '| Width | Steps completed | Hosts contacted | Problems |',
  '|---|---|---|---|',
  ...rows,
  '',
].join('\n');
writeFileSync('docs/measurements/LIVE.md', md);
console.log(md);
if (failures) process.exit(1);
