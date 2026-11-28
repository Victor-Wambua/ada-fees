import { MOCK_HOST, SANDBOX_HOST } from './support/gateway.ts';
import { parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

test.describe('a parent pays by prompt', () => {
  test('through the mock gateway: confirming first, then the receipt', async ({ page, gw }) => {
    await parentSignIn(page);
    await expect(page.getByLabel('Amount to pay (KES)')).toHaveValue('1000');
    await page.getByRole('button', { name: 'Send the prompt' }).click();

    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    await expect(
      page.locator('main').getByText('Nothing is counted as paid until M-Pesa confirms it'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Open receipt R-\d{6}/ })).toBeVisible();

    const sent = gw.callsTo(MOCK_HOST).find((c) => c.method === 'POST');
    expect(sent?.headers['idempotency-key']).toMatch(/^ada-AF[0-9A-Z]{8}-/);
    expect(sent?.headers['authorization']).toBe('Bearer pk_sandbox_duka_demo_4f9c2a7e');
    expect(sent?.body).toMatchObject({
      amount: 1000,
      phone: '254700000007',
      description: 'School fees',
      scenario: 'success',
    });
    expect(String(sent?.body?.reference)).toMatch(/^AF[0-9A-Z]{8}$/);
    expect(gw.callsTo(SANDBOX_HOST)).toHaveLength(0);

    await page.getByRole('link', { name: /Open receipt/ }).click();
    await expect(page.getByRole('heading', { name: 'Fee receipt' })).toBeVisible();
    await expect(page.locator('main').getByText('KES 1,000').first()).toBeVisible();
  });

  test('an amount over the mock gateway limit is explained next to the field, and the offline simulator takes it', async ({
    page,
    gw,
  }) => {
    await parentSignIn(page);
    await page.getByLabel('Amount to pay (KES)').fill('3,500');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.locator('main').getByText(/takes up to KES 1,000 for one prompt/)).toBeVisible();
    await expect(page.getByLabel('Amount to pay (KES)')).toBeFocused();
    expect(gw.calls).toHaveLength(0);

    await page.getByLabel('Offline simulator').check();
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible({ timeout: 30_000 });
    expect(gw.calls, 'the simulator makes no network call').toHaveLength(0);
  });

  test('one payment split across two children, on one receipt', async ({ page }) => {
    await parentSignIn(page);
    await page.getByLabel('Offline simulator').check();
    await page.getByLabel('Choose how to split it between the children').check();
    const boxes = page.getByLabel(/^Amount for /);
    await boxes.nth(0).fill('2000');
    await boxes.nth(1).fill('1500');
    await expect(page.locator('main').getByText('KES 3,500').first()).toBeVisible();
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('link', { name: /Open receipt/ }).click();
    await expect(page.locator('article.receipt-sheet section')).toHaveCount(2);
  });

  test('a cancelled prompt records nothing and can be tried again', async ({ page }) => {
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('cancelled_by_user');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'The prompt was cancelled' })).toBeVisible();
    await expect(
      page.locator('main').getByText('Nothing was charged and nothing was added to the balance'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeVisible();
  });

  test('needs_review is handed to the school and never shown as paid', async ({ page }) => {
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('callback_then_query_disagree');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'The school will check this payment' })).toBeVisible();
    await expect(page.locator('main').getByText('Nothing has been added to the balance yet')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toHaveCount(0);
  });

  test('a reload in the middle of a payment picks it up again', async ({ page, gw }) => {
    await parentSignIn(page);
    await page.getByLabel('What should the demo phone do?').selectOption('timeout_no_callback');
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Check your phone' })).toBeVisible();
    gw.settleLast('succeeded');
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible();
    expect(gw.callsTo(MOCK_HOST).filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  test('a gateway that cannot be reached is explained and nothing is half-made', async ({ page, gw }) => {
    await parentSignIn(page);
    gw.down = true;
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(
      page
        .locator('main')
        .getByText(/could not reach the payment gateway/i)
        .first(),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send the prompt' })).toBeVisible();
  });

  test('wrong details open nothing and say the same thing whichever was wrong', async ({ page }) => {
    await page.goto('/#/pay');
    await page.getByLabel('Admission number').fill('1034');
    await page.getByLabel('Your phone number').fill('0700 000 999');
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await expect(
      page
        .locator('main')
        .getByRole('alert')
        .filter({ hasText: 'could not match that admission number and phone number' }),
    ).toBeVisible();
    await page.getByLabel('Your phone number').fill('abc');
    await page.getByRole('button', { name: 'Show the balance' }).click();
    await expect(page.locator('main').getByText('Enter a Kenyan mobile number')).toBeVisible();
    await expect(page.getByLabel('Your phone number')).toBeFocused();
  });
});

test.describe('the Safaricom sandbox option', () => {
  test('asks every time, charges KES 1, never prefills the phone, and never touches a balance', async ({
    page,
    gw,
  }) => {
    await parentSignIn(page);
    await page.getByLabel('Safaricom sandbox (real prompt)').check();
    await expect(page.getByLabel('Phone to send the prompt to')).toHaveValue('');
    await expect(
      page
        .locator('main')
        .getByText('This sends a real prompt to the phone number you enter. Use only your own number.'),
    ).toBeVisible();
    await expect(
      page
        .locator('main')
        .getByText('we have not checked whether approving a sandbox prompt debits a real wallet'),
    ).toBeVisible();
    await page.getByLabel('Phone to send the prompt to').fill('0711 222 333');

    await page.getByRole('button', { name: 'Send a KES 1 test prompt' }).click();
    await expect(page.locator('main').getByText('Tick the box to send a sandbox prompt.')).toBeVisible();
    expect(gw.callsTo(SANDBOX_HOST), 'nothing is sent before the box is ticked').toHaveLength(0);

    await page.getByLabel(/I understand this sends a real prompt/).check();
    await page.getByRole('button', { name: 'Send a KES 1 test prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Sandbox test succeeded' })).toBeVisible();
    await expect(page.locator('main').getByText(/Test receipt T-000001/)).toBeVisible();
    const sent = gw.callsTo(SANDBOX_HOST).find((c) => c.method === 'POST');
    expect(sent?.body).toMatchObject({ amount: 1, phone: '254711222333' });
    expect(sent?.body).not.toHaveProperty('scenario');
    expect(gw.callsTo(MOCK_HOST)).toHaveLength(0);

    await page.getByRole('button', { name: 'Make another payment' }).click();
    await page.getByLabel('Safaricom sandbox (real prompt)').check();
    await expect(page.getByLabel(/I understand this sends a real prompt/)).not.toBeChecked();
  });
});
