import { officeSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

const SAFARI_TAB =
  'Safari moves Tab between form controls only, unless full keyboard access is on; the engine build follows that, so Tab to links and buttons cannot be tested in WebKit';

test.describe('keyboard only', () => {
  test('the skip link is the first stop and moves focus to the content', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', SAFARI_TAB);
    await page.goto('/#/');
    await page.waitForSelector('#page-title');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
    expect(page.url()).toMatch(/#\/$/);
  });

  test('a parent signs in and pays without a pointer', async ({ page }) => {
    await page.goto('/#/pay');
    await page.waitForSelector('#page-title');
    await page.getByLabel('Admission number').focus();
    await page.keyboard.type('1034');
    await page.keyboard.press('Tab');
    await page.keyboard.type('0700 000 007');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: /^Fees for / })).toBeVisible();
    await expect(page.locator('#page-title')).toBeFocused();

    // Radios move with the arrow keys; the form is submitted with Enter from a text field.
    await page.getByLabel('M-Pesa prompt (mock gateway)').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByLabel('Offline simulator')).toBeChecked();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByLabel('M-Pesa prompt (mock gateway)')).toBeChecked();
    await page.getByLabel('Amount to pay (KES)').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible();
  });

  test('the office is operable by keyboard: sign in, menu, and a dialog that traps focus, closes on Escape and gives focus back', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', SAFARI_TAB);
    await page.goto('/#/office/signin');
    await page.waitForSelector('#page-title');
    await page.getByLabel('Username').focus();
    await page.keyboard.type('bursar');
    await page.keyboard.press('Tab');
    await page.keyboard.type('482913');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();

    await page.goto('/#/office/imports');
    await page.getByRole('button', { name: 'Load the sample statement' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Import', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('link', { name: 'Go to To check' }).focus();
    await page.keyboard.press('Enter');
    const choose = page.getByRole('button', { name: 'Choose 1058' });
    await choose.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // Focus stays inside the dialog however many times Tab is pressed.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => document.activeElement?.closest('dialog') !== null);
      expect(inside, `Tab ${i + 1} left the dialog`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(choose).toBeFocused();
  });

  test('no keyboard trap: Tab always reaches the end of the page and every stop shows a focus ring', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', SAFARI_TAB);
    await officeSignIn(page, 'bursar', '/office/students');
    await page.waitForSelector('#page-title');
    const seen = new Set<string>();
    const unringed: string[] = [];
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        const ring = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
        const label = `${el.tagName.toLowerCase()}:${(el.getAttribute('aria-label') || el.textContent || (el as HTMLInputElement).name || '').trim().slice(0, 24)}`;
        return { label, ring };
      });
      if (!info) break;
      seen.add(info.label);
      if (!info.ring) unringed.push(info.label);
    }
    expect(seen.size).toBeGreaterThan(10);
    expect(unringed).toEqual([]);
  });

  test('the Menu button opens and closes the office list on a phone, from the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await officeSignIn(page, 'bursar');
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await menu.focus();
    await page.keyboard.press('Enter');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await page.getByRole('link', { name: 'Students' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeFocused();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
  });

  test('every view has its own title, one h1, and landmarks', async ({ page }) => {
    const titles = new Set<string>();
    for (const hash of ['/', '/guide', '/office/signin', '/pay']) {
      await page.goto(`/#${hash}`);
      await page.waitForSelector('#page-title');
      await expect.poll(() => page.title()).not.toBe('Setting up · Ada Fees');
      titles.add(await page.title());
      expect(await page.locator('h1').count()).toBe(1);
      expect(await page.locator('main').count()).toBe(1);
      expect(await page.locator('header').count()).toBeGreaterThanOrEqual(1);
      expect(await page.locator('html').getAttribute('lang')).toBe('en-KE');
    }
    expect(titles.size).toBe(4);
  });
});
