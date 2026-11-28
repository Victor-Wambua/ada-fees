import { mkdirSync } from 'node:fs';
import { parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

mkdirSync('docs/screenshots/states', { recursive: true });

test.describe('user preferences', () => {
  test('reduced motion: nothing animates', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('timeout_no_callback');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    const animated = await page.evaluate(
      () =>
        [...document.querySelectorAll('*')].filter(
          (e) =>
            getComputedStyle(e).animationName !== 'none' ||
            parseFloat(getComputedStyle(e).transitionDuration) > 0,
        ).length,
    );
    expect(animated).toBe(0);
  });

  test('forced colours (Windows high contrast): borders, focus and status shapes stay visible', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', 'WebKit does not emulate forced colours');
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/#/pay');
    await page.getByRole('button', { name: 'Fill in the sample family' }).click();
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Fees for / })).toBeVisible();
    const field = page.getByLabel('Amount to pay (KES)');
    const border = await field.evaluate((e) => getComputedStyle(e).borderTopWidth);
    expect(parseFloat(border)).toBeGreaterThanOrEqual(1);
    await field.focus();
    const ring = await field.evaluate((e) => ({
      style: getComputedStyle(e).outlineStyle,
      width: parseFloat(getComputedStyle(e).outlineWidth),
    }));
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThanOrEqual(2);
    await page.screenshot({ path: `docs/screenshots/states/forced-colors-${browserName}.png` });
  });

  test('more contrast: muted text takes the full ink colour', async ({ page }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.goto('/#/');
    await page.waitForSelector('#page-title');
    const same = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return (
        root.getPropertyValue('--ink-2').trim() === root.getPropertyValue('--ink').trim() ||
        root.getPropertyValue('--ink-2').trim() === 'var(--ink)'
      );
    });
    expect(same).toBe(true);
  });

  test('both colour schemes are designed, not inverted: the dark palette has its own accent and surfaces', async ({
    page,
  }) => {
    const read = async (scheme: 'light' | 'dark') => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/#/');
      await page.waitForSelector('#page-title');
      return page.evaluate(() => {
        const s = getComputedStyle(document.documentElement);
        return {
          bg: s.getPropertyValue('--bg').trim(),
          accent: s.getPropertyValue('--accent').trim(),
          surface: s.getPropertyValue('--surface').trim(),
        };
      });
    };
    const light = await read('light');
    const dark = await read('dark');
    expect(light.bg).not.toBe(dark.bg);
    expect(light.accent).not.toBe(dark.accent);
    expect(light.surface).not.toBe(dark.surface);
  });
});
