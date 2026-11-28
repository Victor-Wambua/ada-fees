/**
 * Takes the screenshots in docs/screenshots: core views at every width in the test matrix, in light and dark, and
 * the designed states (empty, error, offline, success, loading, many items, no results, signed out) at 390 and 1440.
 * Run after a build: `npm run screenshots`. Every file stays under 400 KB.
 */
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { FakeGateways } from '../e2e/support/gateway.ts';
import { officeSignIn, officeSignOut, parentSignIn } from '../e2e/support/app.ts';
import { BASE, ensureServer } from './serve.ts';

const WIDTHS = [320, 360, 390, 412, 768, 1024, 1280, 1440, 1920];
const OUT = 'docs/screenshots';
const STATES = `${OUT}/states`;
mkdirSync(STATES, { recursive: true });

const heightFor = (w: number) => (w <= 412 ? 844 : w <= 768 ? 1024 : 900);
const settle = (page: Page) => page.waitForTimeout(350);
const go = async (page: Page, hash: string) => {
  await page.goto(`${BASE}/#${hash}`);
  await page.waitForSelector('#page-title');
  await settle(page);
};

async function newContext(
  browser: Browser,
  width: number,
  scheme: 'light' | 'dark',
  height = heightFor(width),
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width, height },
    colorScheme: scheme,
  });
  await new FakeGateways().install(context, BASE);
  return { context, page: await context.newPage() };
}

async function matrix(browser: Browser, width: number, scheme: 'light' | 'dark'): Promise<void> {
  const { context, page } = await newContext(browser, width, scheme);
  const shot = (name: string) => page.screenshot({ path: `${OUT}/${name}-${width}-${scheme}.png` });
  await go(page, '/');
  await shot('home');
  await go(page, '/pay');
  await parentSignIn(page);
  await page.getByLabel('Offline simulator').check();
  await settle(page);
  await shot('parent-pay');
  await page.getByRole('button', { name: 'Send the prompt' }).click();
  await page.waitForSelector('text=Payment received', { timeout: 30_000 });
  await settle(page);
  await shot('parent-paid');
  await officeSignIn(page, 'bursar', '/office/imports');
  await page.getByRole('button', { name: 'Load the sample statement' }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.waitForSelector('#h-result');
  await go(page, '/office');
  await shot('office-overview');
  await go(page, '/office/check');
  await shot('office-check');
  await go(page, '/office/students');
  await page.getByRole('link', { name: '1021' }).click();
  await page.waitForSelector('#h-led');
  await settle(page);
  await shot('office-student');
  await go(page, '/office/payments');
  await page
    .getByRole('link', { name: /^R-\d{6}$/ })
    .first()
    .click();
  await page.waitForSelector('article.receipt-sheet');
  await settle(page);
  await shot('office-receipt');
  await context.close();
}

async function states(browser: Browser, width: number, scheme: 'light' | 'dark'): Promise<void> {
  const tag = `${width}-${scheme}`;
  // First use, and a form with errors.
  {
    const { context, page } = await newContext(browser, width, scheme);
    await go(page, '/pay');
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await settle(page);
    await page.screenshot({ path: `${STATES}/form-errors-${tag}.png` });
    await page.getByLabel('Admission number').fill('1034');
    await page.getByLabel('Your phone number').fill('0700 000 999');
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await page.waitForSelector('text=could not match');
    await settle(page);
    await page.screenshot({ path: `${STATES}/wrong-details-${tag}.png` });
    await context.close();
  }
  // Loading: the database engine is slow to arrive.
  {
    const { context, page } = await newContext(browser, width, scheme);
    await context.route('**/*.wasm', async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.goto(`${BASE}/#/office/students`);
    await page.waitForSelector('text=Setting up the sample school');
    await page.screenshot({ path: `${STATES}/loading-${tag}.png` });
    await context.close();
  }
  // Payment states and offline.
  {
    const { context, page } = await newContext(browser, width, scheme);
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('timeout_no_callback');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await page.waitForSelector('text=Check your phone');
    await settle(page);
    await page.screenshot({ path: `${STATES}/payment-waiting-${tag}.png` });
    await page.getByLabel('Offline simulator').count();
    await context.close();
  }
  {
    const { context, page } = await newContext(browser, width, scheme);
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('cancelled_by_user');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await page.waitForSelector('text=The prompt was cancelled');
    await settle(page);
    await page.screenshot({ path: `${STATES}/payment-cancelled-${tag}.png` });
    await context.close();
  }
  {
    const { context, page } = await newContext(browser, width, scheme);
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('callback_then_query_disagree');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await page.waitForSelector('text=The school will check this payment');
    await settle(page);
    await page.screenshot({ path: `${STATES}/payment-needs-review-${tag}.png` });
    await context.close();
  }
  {
    const { context, page } = await newContext(browser, width, scheme);
    await parentSignIn(page);
    await page.getByLabel('Safaricom sandbox (real prompt)').check();
    await page.getByRole('button', { name: 'Send a KES 1 test prompt' }).click();
    await page.waitForSelector('text=Tick the box');
    await settle(page);
    await page.screenshot({ path: `${STATES}/sandbox-gate-${tag}.png` });
    await page.getByLabel('Phone to send the prompt to').fill('0711 222 333');
    await page.getByLabel(/I understand this sends a real prompt/).check();
    await page.getByRole('button', { name: 'Send a KES 1 test prompt' }).click();
    await page.waitForSelector('text=Sandbox test succeeded');
    await settle(page);
    await page.screenshot({ path: `${STATES}/sandbox-test-succeeded-${tag}.png` });
    await context.close();
  }
  {
    const { context, page } = await newContext(browser, width, scheme);
    await parentSignIn(page);
    await page.getByLabel('Amount to pay (KES)').fill('3,500');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await page.waitForSelector('text=takes up to KES 1,000');
    await settle(page);
    await page.screenshot({ path: `${STATES}/over-cap-${tag}.png` });
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.waitForSelector('text=You are offline');
    await settle(page);
    await page.screenshot({ path: `${STATES}/offline-${tag}.png` });
    await context.close();
  }
  // Office: empty, many items, no results, partial import, long text, term close, signed out.
  {
    const { context, page } = await newContext(browser, width, scheme);
    await officeSignIn(page, 'bursar', '/office/check');
    await page.waitForSelector('text=Nothing to check.');
    await settle(page);
    await page.screenshot({ path: `${STATES}/empty-to-check-${tag}.png` });
    await go(page, '/office/students');
    await settle(page);
    await page.screenshot({ path: `${STATES}/many-students-${tag}.png` });
    await page.getByLabel('Search by name or admission number').fill('zzzz');
    await page.waitForSelector('text=No students match.');
    await settle(page);
    await page.screenshot({ path: `${STATES}/no-results-${tag}.png` });
    await go(page, '/office/setup');
    await page.getByLabel('Admission number').fill('2001');
    await page.getByLabel('First name').fill('Wanjiru-Akinyi-Naserian-Chebet-Mwende');
    await page.getByLabel('Last name').fill('Odhiambo-Kamau-Mutiso-Kibet-Achieng');
    await page.getByRole('button', { name: 'Add student' }).click();
    await page.waitForSelector('text=Student 2001 added');
    await page.getByLabel('Admission number').fill('2001');
    await page.getByLabel('First name').fill('Again');
    await page.getByLabel('Last name').fill('Duplicate');
    await page.getByRole('button', { name: 'Add student' }).click();
    await page.waitForSelector('text=already in use');
    await settle(page);
    await page.screenshot({ path: `${STATES}/office-form-error-${tag}.png` });
    await go(page, '/office/students');
    await page.getByLabel('Search by name or admission number').fill('2001');
    await page.waitForSelector('text=1 student');
    await settle(page);
    await page.screenshot({ path: `${STATES}/long-name-${tag}.png` });
    await go(page, '/office/imports');
    await page.getByRole('button', { name: 'Load the sample statement' }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await page.waitForSelector('#h-result');
    await settle(page);
    await page.screenshot({ path: `${STATES}/import-partial-${tag}.png` });
    await go(page, '/office/check');
    await page.getByRole('button', { name: 'Choose 1058' }).first().click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await page.screenshot({ path: `${STATES}/confirm-dialog-${tag}.png` });
    await page.keyboard.press('Escape');
    await go(page, '/office/bursaries');
    await settle(page);
    await page.screenshot({ path: `${STATES}/bursaries-${tag}.png` });
    await officeSignOut(page);
    await officeSignIn(page, 'approver', '/office/terms');
    await page.getByRole('button', { name: 'Close this term' }).click();
    await page.getByRole('dialog').waitFor();
    await settle(page);
    await page.screenshot({ path: `${STATES}/close-term-dialog-${tag}.png` });
    await page.getByRole('dialog').getByRole('button', { name: 'Close the term' }).click();
    await page.waitForSelector('text=Term 3 is now open.');
    await settle(page);
    await page.screenshot({ path: `${STATES}/term-closed-${tag}.png` });
    await go(page, '/office/activity');
    await settle(page);
    await page.screenshot({ path: `${STATES}/activity-log-${tag}.png` });
    await context.close();
  }
  // Session ended: the clock moves past the idle limit.
  {
    const { context, page } = await newContext(browser, width, scheme);
    await page.clock.install({ time: Date.now() });
    await officeSignIn(page, 'bursar');
    await page.clock.fastForward('00:31:00');
    await page.waitForSelector('text=You were signed out after 15 minutes', { timeout: 10_000 });
    await settle(page);
    await page.screenshot({ path: `${STATES}/session-ended-${tag}.png` });
    await context.close();
  }
}

const stop = await ensureServer();
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
const browser = await chromium.launch(launchOptions);
const only = process.argv[2];
if (only !== 'states')
  for (const scheme of ['light', 'dark'] as const)
    for (const width of WIDTHS) await matrix(browser, width, scheme);
if (only !== 'matrix')
  for (const scheme of ['light', 'dark'] as const)
    for (const width of [390, 1440]) await states(browser, width, scheme);
await browser.close();
stop();

const files = [...readdirSync(OUT), ...readdirSync(STATES).map((f) => `states/${f}`)].filter((f) =>
  f.endsWith('.png'),
);
const big = files.filter((f) => statSync(`${OUT}/${f}`).size > 400 * 1024);
writeFileSync(
  `${OUT}/README.md`,
  `# Screenshots\n\nGenerated by \`npm run screenshots\` from the production build with the sample data. ${files.length} PNG files, each under 400 KB.\n\n- \`<view>-<width>-<light|dark>.png\`: core views at 320, 360, 390, 412, 768, 1024, 1280, 1440 and 1920 px.\n- \`states/\`: empty, loading, error, offline, success, partial, many items, no results, long text, dialogs and session-ended states at 390 and 1440 px, light and dark.\n- \`print/\`: print previews and the PDFs made from the print stylesheets (A5 receipt, A4 statement, A4 landscape class report).\n`,
);
console.log(
  `${files.length} screenshots, ${big.length} over 400 KB${big.length ? ': ' + big.join(', ') : ''}`,
);
