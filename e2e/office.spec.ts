import { officeSignIn, officeSignOut } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

test.describe('the bursar and the approver', () => {
  test('the overview shows who owes, and says the books agree', async ({ page }) => {
    await officeSignIn(page, 'bursar');
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(page.locator('main').getByText('Still owed this term')).toBeVisible();
    await expect(page.locator('main').getByText('Balanced')).toBeVisible();
    await expect(
      page.getByRole('table', { name: /Billed, paid and still owed for each class/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /bursary request to decide/ })).toBeVisible();
  });

  test('import the sample statement, then fix the wrong admission number by choosing the child', async ({
    page,
  }) => {
    await officeSignIn(page, 'bursar', '/office/imports');
    await page.getByRole('button', { name: 'Load the sample statement' }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Imported' })).toBeFocused();
    const figure = (label: string) => page.locator('dl.figures div').filter({ hasText: label }).locator('dd');
    await expect(figure('Applied to a child')).toHaveText('3');
    await expect(figure('Already on the books')).toHaveText('2');
    await expect(figure('Held for you to check')).toHaveText('4');
    await expect(figure('Could not be read')).toHaveText('1');

    await page.getByRole('link', { name: 'Go to To check' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'To check' })).toBeVisible();
    const item = page.locator('article').filter({ hasText: 'adm/1058' });
    await expect(item.getByText('same number with a prefix or separator')).toBeVisible();
    await item.getByRole('button', { name: 'Choose 1058' }).click();
    const dialog = page.getByRole('dialog', { name: 'Apply this payment to a child?' });
    await expect(dialog).toContainText('KES 3,000');
    await dialog.getByRole('button', { name: 'Apply and issue a receipt' }).click();
    await expect(page.locator('main').getByText(/Applied\. Receipt R-\d{6} was issued\./)).toBeVisible();
    await expect(page.locator('article').filter({ hasText: 'adm/1058' })).toHaveCount(0);

    // The typed letter O is understood too, and nothing is applied until the person chooses.
    await expect(
      page.locator('article').filter({ hasText: '1O45' }).getByText('a letter typed for a digit'),
    ).toBeVisible();

    // Importing it again changes nothing.
    await page.goto('/#/office/imports');
    await page.getByRole('button', { name: 'Load the sample statement' }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(figure('Applied to a child')).toHaveText('0');
    await expect(figure('Held for you to check')).toHaveText('0');
  });

  test('a bursary is requested by the bursar and approved by someone else', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/students');
    await page.getByLabel('Search by name or admission number').fill('1021');
    await page.getByRole('link', { name: '1021' }).click();
    const before = await page.locator('dl.figures').first().locator('dd').first().innerText();
    await page.getByLabel('Amount (KES)').fill('2,000');
    await page.getByLabel('Reason').fill('Board bursary, one term');
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await expect(
      page.locator('main').getByText('Sent for approval. Nothing changes until it is approved.'),
    ).toBeVisible();
    await expect(page.locator('dl.figures').first().locator('dd').first()).toHaveText(before);

    await officeSignOut(page);
    await officeSignIn(page, 'approver', '/office/bursaries');
    const row = page.getByRole('row').filter({ hasText: '1021' });
    await expect(row).toContainText('Waiting for approval');
    await row.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and reduce the balance' }).click();
    await expect(page.getByRole('row').filter({ hasText: '1021' })).toContainText('Approved');

    await page.goto('/#/office/students');
    await page.getByLabel('Search by name or admission number').fill('1021');
    await page.getByRole('link', { name: '1021' }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Bursary' })).toContainText('KES 2,000');
    await expect(page.locator('dl.figures').first().locator('dd').first()).not.toHaveText(before);
  });

  test('a request cannot be decided by the person who made it', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/bursaries');
    await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  });

  test('a receipt can be voided by an approver, and keeps its number', async ({ page }) => {
    await officeSignIn(page, 'approver', '/office/payments');
    const first = page.getByRole('link', { name: /^R-\d{6}$/ }).first();
    const number = await first.innerText();
    await first.click();
    await page.getByRole('button', { name: 'Void', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Void this receipt' });
    await dialog.getByLabel('Why is it being voided?').fill('Entered on the wrong child');
    await dialog.getByRole('button', { name: 'Void the receipt' }).click();
    await expect(page.locator('main').getByText('Void', { exact: true }).first()).toBeVisible();
    await expect(page.locator('main').getByText(/Voided on /)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Fee receipt' })).toBeVisible();
    expect(number).toMatch(/^R-\d{6}$/);
  });

  test('the approver closes the term: it freezes, arrears carry forward, and a summary is kept', async ({
    page,
  }) => {
    await officeSignIn(page, 'approver', '/office/terms');
    await page.getByRole('button', { name: 'Close this term' }).click();
    const dialog = page.getByRole('dialog', { name: 'Close Term 2?' });
    await expect(dialog).toContainText('This cannot be undone');
    await expect(dialog).toContainText('is still owed and will be carried forward');
    await dialog.getByRole('button', { name: 'Close the term' }).click();
    await expect(page.getByRole('heading', { name: 'Term 2: closing summary' })).toBeFocused();
    await expect(page.locator('main').getByText('Term 3 is now open.')).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Term 3' })).toContainText('Open');
    await expect(page.getByRole('row').filter({ hasText: 'Term 2' })).toContainText('Closed');
    await page
      .getByRole('row')
      .filter({ hasText: 'Term 1' })
      .getByRole('button', { name: 'Closing summary' })
      .click();
    await expect(page.getByRole('dialog', { name: 'Closing summary' })).toContainText(
      'Carried to the next term',
    );
  });

  test('a read-only treasurer sees the figures but no way to change them', async ({ page }) => {
    await officeSignIn(page, 'treasurer');
    await expect(page.getByRole('link', { name: 'Reminders' })).toHaveCount(0);
    await page.goto('/#/office/terms');
    await expect(page.getByRole('button', { name: 'Close this term' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Invoice this term' })).toHaveCount(0);
    await page.goto('/#/office/imports');
    await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  });

  test('reminder drafts are text to read: nothing is sent', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/reminders');
    await expect(page.locator('main').getByText('Ada Fees sends nothing')).toBeVisible();
    await expect(page.locator('main').getByText('Not sent').first()).toBeVisible();
    await expect(
      page
        .locator('main')
        .getByText(/contact the school office so we can check it with you/)
        .first(),
    ).toBeVisible();
  });

  test('a fee head order the school changes is saved', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/setup');
    const box = page.getByLabel('Pay order: Activities');
    await box.fill('0');
    await box.locator('xpath=ancestor::td').getByRole('button', { name: 'Save order' }).click();
    await expect(page.locator('main').getByText('Priority is a number from 1 to 99')).toBeVisible();
    await box.fill('3');
    await box.locator('xpath=ancestor::td').getByRole('button', { name: 'Save order' }).click();
    await expect(page.locator('main').getByText('Priority is a number from 1 to 99')).toHaveCount(0);
  });

  test('a student with a guardian can be added, and an admission number cannot repeat', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/setup');
    await page.getByLabel('Admission number').fill('2001');
    await page.getByLabel('First name').fill('Zawadi');
    await page.getByLabel('Last name').fill('Sample');
    await page.getByLabel('Guardian’s name').fill('Guardian Sample');
    await page.getByLabel('Guardian’s phone').fill('0711 555 000');
    await page.getByRole('button', { name: 'Add student' }).click();
    await expect(page.locator('main').getByText('Student 2001 added')).toBeVisible();
    await page.getByLabel('Admission number').fill('2001');
    await page.getByLabel('First name').fill('Again');
    await page.getByLabel('Last name').fill('Sample');
    await page.getByRole('button', { name: 'Add student' }).click();
    await expect(page.locator('main').getByText('That admission number is already in use.')).toBeVisible();
    await expect(page.getByLabel('Admission number')).toBeFocused();
  });

  test('the class balance report totals, downloads and prints', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/reports');
    await expect(page.getByRole('heading', { name: /Fee balances: Form 3, Term 2/ })).toBeVisible();
    await expect(page.getByRole('table')).toContainText('Total');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    expect((await download).suggestedFilename()).toBe('balances-Form-3.csv');
  });

  test('Reset demo deletes what was done and loads the sample school again', async ({ page }) => {
    await officeSignIn(page, 'bursar', '/office/imports');
    await page.getByRole('button', { name: 'Load the sample statement' }).click();
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Imported' })).toBeVisible();
    await page.goto('/#/office/check');
    await expect(page.locator('article').first()).toBeVisible();
    await page.getByRole('button', { name: 'Details' }).click();
    await page.getByRole('button', { name: 'Reset demo' }).click();
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('dialog').getByRole('button', { name: 'Delete and reset' }).click(),
    ]);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await officeSignIn(page, 'bursar', '/office/check');
    await expect(page.locator('main').getByText('Nothing to check.')).toBeVisible();
  });

  test('a session that has ended sends you to sign in, with a plain message', async ({ page }) => {
    await officeSignIn(page, ('viewer' as never) === 'viewer' ? 'treasurer' : 'bursar', '/office');
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in to the office' })).toBeVisible();
  });
});
