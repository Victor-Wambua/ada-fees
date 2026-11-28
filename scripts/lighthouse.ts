/**
 * Runs Lighthouse (mobile profile, simulated Slow 4G and 4x CPU slowdown, the defaults) on the public views and
 * writes docs/measurements/LIGHTHOUSE.md. Views behind a sign-in cannot be audited by Lighthouse (a fresh browser
 * profile per run), so the app views are covered by axe, the perf script and the browser tests instead.
 *
 * Usage: `npm run lighthouse` (local preview) or `ADA_URL=https://victor-wambua.github.io/ada-fees npm run lighthouse`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { BASE, ensureServer } from './serve.ts';

const views = [
  ['Landing page', `${BASE}/`],
  ['Guided path', `${BASE}/#/guide`],
  ['Parent sign-in (loads the database engine)', `${BASE}/#/pay`],
  ['Office sign-in (loads the database engine)', `${BASE}/#/office/signin`],
] as const;

const stop = await ensureServer();
const chrome = await chromeLauncher.launch({
  chromePath: process.env.CHROME_PATH,
  chromeFlags: ['--headless=new', '--no-sandbox'],
});
const rows: string[] = [];
const summary: Record<string, unknown>[] = [];
for (const [name, url] of views) {
  const result = await lighthouse(url, {
    port: chrome.port,
    output: 'json',
    logLevel: 'error',
    onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
  });
  const lhr = result?.lhr;
  if (!lhr) throw new Error(`no result for ${url}`);
  const score = (k: string) => Math.round(((lhr.categories[k]?.score as number) ?? 0) * 100);
  const metric = (id: string) => lhr.audits[id]?.displayValue ?? '';
  rows.push(
    `| ${name} | ${score('performance')} | ${score('accessibility')} | ${score('best-practices')} | ${score('seo')} | ${metric('largest-contentful-paint')} | ${metric('cumulative-layout-shift')} | ${metric('total-blocking-time')} | ${metric('total-byte-weight')} |`,
  );
  const failed = Object.values(lhr.audits)
    .filter(
      (a) =>
        a.score !== null &&
        a.score < 0.9 &&
        a.scoreDisplayMode !== 'informative' &&
        a.scoreDisplayMode !== 'notApplicable',
    )
    .map((a) => `${a.id} (${a.score})`);
  summary.push({
    name,
    url,
    performance: score('performance'),
    accessibility: score('accessibility'),
    bestPractices: score('best-practices'),
    seo: score('seo'),
    lcp: metric('largest-contentful-paint'),
    cls: metric('cumulative-layout-shift'),
    tbt: metric('total-blocking-time'),
    bytes: metric('total-byte-weight'),
    audits_below_90: failed,
  });
}
await chrome.kill();
stop();
mkdirSync('docs/measurements', { recursive: true });
writeFileSync(
  'docs/measurements/lighthouse.json',
  JSON.stringify(
    {
      base: BASE,
      version: (await import('lighthouse/package.json', { with: { type: 'json' } })).default.version,
      summary,
    },
    null,
    2,
  ) + '\n',
);
const md = [
  '# Lighthouse (mobile)',
  '',
  `Run by \`npm run lighthouse\` against ${BASE}. Mobile form factor, simulated throttling (Slow 4G, 4x CPU). Categories: performance, accessibility, best practices, SEO.`,
  '',
  '| View | Performance | Accessibility | Best practices | SEO | LCP | CLS | TBT | Total bytes |',
  '|---|---|---|---|---|---|---|---|---|',
  ...rows,
  '',
  ...summary
    .filter((s) => (s.audits_below_90 as string[]).length)
    .map((s) => `- ${s.name}: audits below 0.9: ${(s.audits_below_90 as string[]).join(', ')}`),
  '',
].join('\n');
writeFileSync('docs/measurements/LIGHTHOUSE.md', md);
console.log(md);
