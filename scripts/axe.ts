/**
 * Runs axe-core on every view at 320 and 1440 px, in light and dark, and records the result.
 * Fails (exit 1) on any serious or critical violation. Run after a build: `npm run build && npm run axe`.
 * Writes docs/measurements/axe.json and docs/measurements/AXE.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { chromium, type Browser, type Page } from '@playwright/test';
import { FakeGateways } from '../e2e/support/gateway.ts';
import { officeSignIn, officeSignOut, parentSignIn } from '../e2e/support/app.ts';
import { BASE, ensureServer } from './serve.ts';

interface Row {
  view: string;
  width: number;
  scheme: string;
  violations: { id: string; impact: string; help: string; nodes: number }[];
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const rows: Row[] = [];

async function scan(page: Page, view: string, width: number, scheme: string): Promise<void> {
  await page.waitForSelector('#page-title');
  await page.waitForTimeout(300);
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  rows.push({
    view,
    width,
    scheme,
    violations: r.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? 'minor',
      help: v.help,
      nodes: v.nodes.length,
    })),
  });
}

async function go(page: Page, hash: string): Promise<void> {
  await page.goto(`${BASE}/#${hash}`);
  await page.waitForSelector('#page-title');
  await page.waitForTimeout(250);
}

async function run(browser: Browser, width: number, scheme: 'light' | 'dark'): Promise<void> {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width, height: 900 },
    colorScheme: scheme,
  });
  const gw = new FakeGateways();
  await gw.install(context, BASE);
  const page = await context.newPage();
  const s = (view: string) => scan(page, view, width, scheme);

  // public
  for (const [name, hash] of [
    ['home', '/'],
    ['guide', '/guide'],
    ['office sign-in', '/office/signin'],
    ['parent sign-in', '/pay'],
  ] as const) {
    await go(page, hash);
    await s(name);
  }
  // an error state on a form
  await go(page, '/pay');
  await page.getByRole('button', { name: 'Show the balance' }).click();
  await s('parent sign-in with errors');

  // parent
  await parentSignIn(page);
  await s('parent balance');
  await page.getByLabel('Choose how to split it between the children').check();
  await s('parent balance with split');
  await page.getByRole('button', { name: 'Pay oldest balance first instead' }).click();
  await page.getByLabel('Safaricom sandbox (real prompt)').check();
  await s('parent sandbox gate');
  await page.getByLabel('M-Pesa prompt (mock gateway)').check();
  await page.getByRole('button', { name: 'Send the prompt' }).click();
  await page.waitForSelector('text=Check your phone');
  await s('parent waiting for M-Pesa');
  await page.waitForSelector('text=Payment received', { timeout: 30_000 });
  await s('parent payment received');
  const receipt = await page.getByRole('link', { name: /Open receipt R-/ }).getAttribute('href');
  const statement = await page.locator('a[href^="#/pay/statement/"]').first().getAttribute('href');
  if (receipt) {
    await go(page, receipt.replace(/^#/, ''));
    await s('parent receipt');
  }
  if (statement) {
    await go(page, statement.replace(/^#/, ''));
    await s('parent statement');
  }

  // office: bursar
  await officeSignIn(page, 'bursar', '/office/imports');
  await s('office imports');
  await page.getByRole('button', { name: 'Load the sample statement' }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.waitForSelector('#h-result');
  await s('office imports with result');
  for (const [name, hash] of [
    ['office overview', '/office'],
    ['office students', '/office/students'],
    ['office payments', '/office/payments'],
    ['office to check', '/office/check'],
    ['office bursaries', '/office/bursaries'],
    ['office terms', '/office/terms'],
    ['office set up', '/office/setup'],
    ['office reports', '/office/reports'],
    ['office reminders', '/office/reminders'],
  ] as const) {
    await go(page, hash);
    await s(name);
  }
  await go(page, '/office/check');
  await page.getByRole('button', { name: 'Choose 1058' }).first().click();
  await page.getByRole('dialog').waitFor();
  await s('office to check, confirm dialog');
  await page.keyboard.press('Escape');
  await go(page, '/office/students');
  await page.getByRole('link', { name: '1021' }).click();
  await page.waitForSelector('#h-led');
  await s('office student');
  const sid = page.url().split('/').pop();
  await go(page, `/office/statement/${sid}`);
  await s('office statement');
  await go(page, '/office/payments');
  await page
    .getByRole('link', { name: /^R-\d{6}$/ })
    .first()
    .click();
  await page.waitForSelector('article.receipt-sheet');
  await s('office receipt');

  // office: approver
  await officeSignOut(page);
  await officeSignIn(page, 'approver', '/office/terms');
  await page.getByRole('button', { name: 'Close this term' }).click();
  await page.getByRole('dialog').waitFor();
  await s('office close-term dialog');
  await page.keyboard.press('Escape');
  await go(page, '/office/activity');
  await s('office activity log');
  await go(page, '/office/bursaries');
  await s('office bursaries (approver)');
  await context.close();
}

const stop = await ensureServer();
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
const browser = await chromium.launch(launchOptions);
for (const scheme of ['light', 'dark'] as const)
  for (const width of [320, 1440]) await run(browser, width, scheme);
await browser.close();
stop();

mkdirSync('docs/measurements', { recursive: true });
writeFileSync('docs/measurements/axe.json', JSON.stringify(rows, null, 2) + '\n');
const bad = rows.flatMap((r) =>
  r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ ...v, view: r.view, width: r.width, scheme: r.scheme })),
);
const minor = rows.flatMap((r) =>
  r.violations
    .filter((v) => v.impact !== 'serious' && v.impact !== 'critical')
    .map((v) => ({ ...v, view: r.view, width: r.width, scheme: r.scheme })),
);
const views = new Set(rows.map((r) => r.view));
const md = [
  '# axe results',
  '',
  `Run by \`npm run axe\` against the production build: ${views.size} views, each at 320 and 1440 px, light and dark (${rows.length} scans). Rule sets: ${TAGS.join(', ')}.`,
  '',
  `- Serious or critical violations: **${bad.length}**`,
  `- Moderate or minor violations: **${minor.length}**`,
  '',
  ...(bad.length
    ? [
        '## Serious or critical',
        '',
        ...bad.map(
          (b) =>
            `- ${b.view} (${b.width}px, ${b.scheme}): ${b.id} (${b.impact}), ${b.nodes} node(s): ${b.help}`,
        ),
        '',
      ]
    : []),
  ...(minor.length
    ? [
        '## Moderate or minor',
        '',
        ...minor.map(
          (b) =>
            `- ${b.view} (${b.width}px, ${b.scheme}): ${b.id} (${b.impact}), ${b.nodes} node(s): ${b.help}`,
        ),
        '',
      ]
    : []),
  '## Views scanned',
  '',
  ...[...views].map((v) => `- ${v}`),
  '',
].join('\n');
writeFileSync('docs/measurements/AXE.md', md);
console.log(`scans: ${rows.length}, serious/critical: ${bad.length}, other: ${minor.length}`);
for (const b of bad) console.log(`  ${b.view} ${b.width} ${b.scheme}: ${b.id} (${b.impact}) x${b.nodes}`);
for (const b of minor.slice(0, 20))
  console.log(`  (minor) ${b.view} ${b.width} ${b.scheme}: ${b.id} x${b.nodes}`);
if (bad.length > 0) process.exit(1);
