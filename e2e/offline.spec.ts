import { officeSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

test.use({ serviceWorkers: 'allow' });

test.describe('offline', () => {
  test.skip(
    ({ browserName }) => browserName === 'firefox',
    "Playwright's offline mode does not reach a service-worker-served reload in Firefox",
  );
  test('after one visit the app opens, signs in and works with no network', async ({ page, context }) => {
    await page.goto('/#/');
    await page.waitForSelector('#page-title');
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller)
        await new Promise<void>((r) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true }),
        );
      return reg.scope;
    });
    // The worker has cached every file; a reload while online lets it take over the page.
    await page.reload();
    await page.waitForSelector('#page-title');
    await context.setOffline(true);
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: 'School fees, matched to the right child' }),
    ).toBeVisible();
    await expect(page.getByText('You are offline. The demo keeps working.')).toBeVisible();
    await officeSignIn(page, 'bursar');
    await expect(page.getByText('Balanced')).toBeVisible();
  });

  test('the offline simulator takes a payment with no network at all', async ({ page, context }) => {
    await page.goto('/#/pay');
    await page.waitForSelector('#page-title');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.getByRole('button', { name: 'Fill in the sample family' }).click();
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByText('You are offline. The demo keeps working.')).toBeVisible();
    await page.getByLabel('Offline simulator').check();
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible({ timeout: 30_000 });
  });
});
