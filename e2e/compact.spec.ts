import { parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

test.describe('compact parent ledger and one-line banner', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the banner is one line, and its details hold the full text, Try this and Reset demo', async ({
    page,
  }) => {
    await page.goto('/#/');
    await page.waitForSelector('#page-title');
    const banner = page.getByRole('region', { name: 'About this demo' });
    const h = await banner.evaluate((e) => e.getBoundingClientRect().height);
    expect(h, 'the collapsed banner is one line').toBeLessThanOrEqual(60);
    const toggle = banner.getByRole('button', { name: 'Details' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(banner.getByRole('button', { name: 'Reset demo' })).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(banner).toContainText('No real money moves and no real person is in the data.');
    await expect(banner.getByRole('link', { name: 'Try this' })).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Reset demo' })).toBeVisible();
    await toggle.click();
    await expect(banner.getByRole('button', { name: 'Reset demo' })).toBeHidden();
  });

  test('the balance for a two-child family is short: total first, a compact row per fee head, paid lines folded away', async ({
    page,
  }) => {
    await parentSignIn(page);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    console.log('balance page height at 390 px:', height);
    expect(height, 'page height at 390 px').toBeLessThanOrEqual(3600);

    const first = page.locator('section.section[id^="ledger-"]').first();
    // The total owed comes first, before any table.
    const order = await first.evaluate((e) =>
      [...e.children].map((c) => c.tagName + (c.className ? '.' + c.className : '')).slice(0, 3),
    );
    expect(order[1]).toContain('DL');
    // Rows are real table rows with four cells, not stacked blocks.
    const rows = first.getByRole('row');
    expect(await rows.count()).toBeGreaterThan(1);
    await expect(first.getByRole('columnheader', { name: /^Billed/ }).first()).toBeVisible();
    const rowHeight = await first
      .locator('tbody tr')
      .first()
      .evaluate((e) => e.getBoundingClientRect().height);
    expect(rowHeight).toBeLessThanOrEqual(64);

    const toggle = first.getByRole('button', { name: /^Show paid lines/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const before = await first.locator('tbody tr').count();
    await toggle.click();
    await expect(first.getByRole('button', { name: 'Hide paid lines' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(await first.locator('tbody tr').count()).toBeGreaterThan(before);
    // A paid line is labelled by its numbers (balance 0), not by colour.
    await expect(
      first.locator('tbody tr', { hasText: 'carried to the next term' }).first().locator('td').last(),
    ).toHaveText('0');
    await first.getByRole('button', { name: 'Hide paid lines' }).click();
    expect(await first.locator('tbody tr').count()).toBe(before);
  });

  test('it fits at 320 px with no sideways scroll, and the toggle is a 44 px target', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await parentSignIn(page);
    const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    expect(o.s).toBeLessThanOrEqual(o.w);
    const h = await page
      .getByRole('button', { name: /^Show paid lines/ })
      .first()
      .evaluate((e) => e.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(43.5);
  });
});
