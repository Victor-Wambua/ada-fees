import type { Page } from '@playwright/test';
import { officeSignIn, parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

const WIDTHS = [320, 360, 390, 412, 768, 1024, 1280, 1440, 1920];

const overflow = (page: Page) =>
  page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));

async function noSideScroll(page: Page, label: string) {
  await page.waitForSelector('#page-title');
  await page.waitForTimeout(150);
  const o = await overflow(page);
  expect(o.scroll, `${label}: the page scrolls sideways (${o.scroll} > ${o.inner})`).toBeLessThanOrEqual(
    o.inner,
  );
}

test.describe('every core view fits every width in the matrix', () => {
  for (const width of WIDTHS) {
    test(`${width}px: no sideways scroll on public, parent and office views`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const hash of ['/', '/guide', '/office/signin', '/pay']) {
        await page.goto(`/#${hash}`);
        await noSideScroll(page, `${width} ${hash}`);
      }
      await parentSignIn(page);
      await noSideScroll(page, `${width} parent balance`);
      await page.getByLabel('Choose how to split it between the children').check();
      await noSideScroll(page, `${width} parent split`);
      await page.getByLabel('Safaricom sandbox (real prompt)').check();
      await noSideScroll(page, `${width} parent sandbox`);
      await officeSignIn(page, 'bursar');
      for (const hash of [
        '/office',
        '/office/students',
        '/office/payments',
        '/office/check',
        '/office/imports',
        '/office/terms',
        '/office/setup',
        '/office/reports',
        '/office/reminders',
        '/office/bursaries',
      ]) {
        await page.goto(`/#${hash}`);
        await noSideScroll(page, `${width} ${hash}`);
      }
      await page.goto('/#/office/students');
      await page.getByRole('link', { name: '1021' }).click();
      await noSideScroll(page, `${width} student`);
    });
  }
});

test.describe('touch targets and spacing on a phone', () => {
  test('buttons, fields and navigation links are at least 44 px tall', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const tooSmall = async (label: string) => {
      const bad = await page.evaluate(() => {
        const out: string[] = [];
        const sel =
          'button, a.btn, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), nav a, td a, summary';
        for (const el of document.querySelectorAll<HTMLElement>(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
          if (el.closest('.vh') || el.classList.contains('skip-link')) continue;
          if (r.height < 43.5 || r.width < 43.5)
            out.push(
              `${el.tagName.toLowerCase()} "${(el.textContent || (el as HTMLInputElement).name || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`,
            );
        }
        return out;
      });
      expect(bad, `${label}: targets under 44px`).toEqual([]);
    };
    await page.goto('/#/');
    await tooSmall('home');
    await parentSignIn(page);
    await tooSmall('parent');
    await officeSignIn(page, 'bursar');
    await page.getByRole('button', { name: 'Menu' }).click();
    await tooSmall('office with menu open');
    for (const hash of ['/office/students', '/office/check', '/office/imports', '/office/setup']) {
      await page.goto(`/#${hash}`);
      await page.waitForSelector('#page-title');
      await tooSmall(hash);
    }
  });

  test('checkboxes and radios have a 44 px row to tap', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await parentSignIn(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.check')]
        .filter((c) => c.getBoundingClientRect().height < 43.5)
        .map((c) => c.textContent?.trim().slice(0, 30)),
    );
    expect(small).toEqual([]);
  });
});

test.describe('zoom, text size, orientation and the on-screen keyboard', () => {
  test('200% and 400% zoom equivalents (640 and 320 CSS px) lose nothing', async ({ page }) => {
    await parentSignIn(page);
    for (const width of [640, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/#/pay/balance');
      await noSideScroll(page, `zoom ${width}`);
      await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeVisible();
    }
  });

  test('text at 200% still fits at 320 px and keeps every control', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await parentSignIn(page);
    await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await noSideScroll(page, 'text size 200%');
    await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeVisible();
    await page.goto('/#/office/signin');
    await noSideScroll(page, 'text size 200% sign-in');
  });

  test('turning the phone sideways keeps what was typed and still fits', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await parentSignIn(page);
    await page.getByLabel('Amount to pay (KES)').fill('750');
    await page.getByLabel('Phone to send the prompt to').fill('0711 000 111');
    await page.setViewportSize({ width: 844, height: 390 });
    await noSideScroll(page, 'landscape');
    await expect(page.getByLabel('Amount to pay (KES)')).toHaveValue('750');
    await expect(page.getByLabel('Phone to send the prompt to')).toHaveValue('0711 000 111');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByLabel('Amount to pay (KES)')).toHaveValue('750');
  });

  test('with the keyboard up (a short viewport) the active field and the Send button stay reachable, and nothing is pinned over them', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 360 });
    await parentSignIn(page);
    const field = page.getByLabel('Phone to send the prompt to');
    await field.focus();
    await expect(field).toBeInViewport();
    await page.getByRole('button', { name: 'Send the prompt' }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeInViewport();
    const pinned = await page.evaluate(
      () =>
        [...document.querySelectorAll('*')].filter(
          (e) =>
            ['fixed', 'sticky'].includes(getComputedStyle(e).position) &&
            getComputedStyle(e).display !== 'none',
        ).length,
    );
    expect(pinned).toBe(0);
  });
});

test.describe('wide screens keep a readable line and no empty canvas', () => {
  test('at 1920 px the content column is capped and paragraphs are about 70 characters', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.goto('/#/');
    await page.waitForSelector('#page-title');
    const m = await page.evaluate(() => {
      const page = document.querySelector('.page') as HTMLElement;
      const lede = document.querySelector('.lede') as HTMLElement;
      const para = document.querySelector('.prose') as HTMLElement;
      const ch = parseFloat(getComputedStyle(para).fontSize) * 0.5;
      return {
        page: page.getBoundingClientRect().width,
        lede: lede.getBoundingClientRect().width,
        parChars: para.getBoundingClientRect().width / ch,
      };
    });
    expect(m.page).toBeLessThanOrEqual(1200);
    expect(m.lede).toBeLessThanOrEqual(760);
    expect(m.parChars).toBeLessThanOrEqual(100);
  });
});
