import { mkdirSync, writeFileSync } from 'node:fs';
import { officeSignIn, parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

/** PDF page size from the first /MediaBox in the file, in millimetres. */
function pageSizeMm(pdf: Buffer): { w: number; h: number } {
  const m = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'));
  if (!m) throw new Error('no MediaBox in the PDF');
  return { w: Math.round((Number(m[1]) / 72) * 25.4), h: Math.round((Number(m[2]) / 72) * 25.4) };
}

mkdirSync('docs/screenshots/print', { recursive: true });

test.describe('print layouts', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'page.pdf() exists only in Chromium');
  test('a receipt prints on A5 with nothing but the receipt', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/payments');
    await page
      .getByRole('link', { name: /^R-\d{6}$/ })
      .first()
      .click();
    await expect(page.locator('article.receipt-sheet')).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    for (const hidden of ['.banner', '.page-head', 'nav.nav', '.no-print']) {
      for (const el of await page.locator(hidden).all()) await expect(el).toBeHidden();
    }
    await expect(page.locator('article.receipt-sheet')).toBeVisible();
    const pdf = await page.pdf({ preferCSSPageSize: true });
    const size = pageSizeMm(pdf);
    expect(size).toEqual({ w: 148, h: 210 }); // A5 portrait
    writeFileSync('docs/screenshots/print/receipt-a5.pdf', pdf);
    await page.screenshot({ path: 'docs/screenshots/print/receipt-print-preview.png', fullPage: true });
    const text = await page.locator('article.receipt-sheet').innerText();
    expect(text).toContain('Fee receipt');
    expect(text).toMatch(/R-\d{6}/);
    expect(text).toContain('KES');
  });

  test('a fee statement prints on A4 portrait and shows the admission number and first name only', async ({
    page,
  }) => {
    await parentSignIn(page);
    await page.locator('a[href^="#/pay/statement/"]').first().click();
    await expect(page.locator('article.statement-sheet')).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ preferCSSPageSize: true });
    expect(pageSizeMm(pdf)).toEqual({ w: 210, h: 297 });
    writeFileSync('docs/screenshots/print/statement-a4.pdf', pdf);
    await page.screenshot({ path: 'docs/screenshots/print/statement-print-preview.png', fullPage: true });
    const text = await page.locator('article.statement-sheet').innerText();
    expect(text).toMatch(/\(10\d\d\)/);
    expect(text).toContain('paybill 000000');
    expect(text).not.toMatch(/Guardian|0700/);
  });

  test('the class balance report prints on A4 landscape, one row per child, with totals', async ({
    page,
  }) => {
    await officeSignIn(page, 'bursar', '/office/reports');
    await expect(page.locator('article.report-sheet')).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('article.report-sheet tbody tr')).toHaveCount(12);
    await expect(page.locator('article.report-sheet tfoot')).toContainText('Total');
    const pdf = await page.pdf({ preferCSSPageSize: true });
    expect(pageSizeMm(pdf)).toEqual({ w: 297, h: 210 });
    writeFileSync('docs/screenshots/print/class-report-a4-landscape.pdf', pdf);
    await page.screenshot({ path: 'docs/screenshots/print/class-report-print-preview.png', fullPage: true });
    const text = await page.locator('article.report-sheet').innerText();
    expect(text).not.toMatch(/Mbugua [A-Z]/);
  });
});
