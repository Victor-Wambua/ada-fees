import { expect, type Page } from '@playwright/test';

export type Role = 'bursar' | 'approver' | 'treasurer';
const LABEL: Record<Role, RegExp> = {
  bursar: /Fill in the Bursar/,
  approver: /Fill in the Deputy head/,
  treasurer: /Fill in the Board treasurer/,
};

/** Opens the office and signs in as a sample account, through the real sign-in form. */
export async function officeSignIn(page: Page, role: Role = 'bursar', goto = '/office'): Promise<void> {
  await page.goto(`/#/office/signin?next=${encodeURIComponent(goto)}`);
  await page.getByRole('button', { name: LABEL[role] }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

export async function officeSignOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to the office' })).toBeVisible();
}

/** Opens the parent page and signs in as the sample family (admission 1034, two children). */
export async function parentSignIn(page: Page): Promise<void> {
  await page.goto('/#/pay');
  await page.getByRole('button', { name: 'Fill in the sample family' }).click();
  await page.getByRole('button', { name: 'Show the balance' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Fees for / })).toBeVisible();
}

/** Waits for the in-page server to be ready (the sign-in screen or the home page shows the page heading). */
export async function ready(page: Page): Promise<void> {
  await page.waitForSelector('#page-title');
}
