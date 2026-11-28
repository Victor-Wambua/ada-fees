import { mkdirSync, writeFileSync } from 'node:fs';
import { MOCK_HOST } from './support/gateway.ts';
import { officeSignIn, parentSignIn } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

test.describe('no third-party requests', () => {
  test('a full session contacts only this site, and the gateway when a parent pays through it', async ({
    page,
    gw,
    baseURL,
  }) => {
    const hosts = new Map<string, number>();
    const types = new Map<string, number>();
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.protocol === 'data:' || u.protocol === 'blob:') return;
      hosts.set(u.host, (hosts.get(u.host) ?? 0) + 1);
      types.set(r.resourceType(), (types.get(r.resourceType()) ?? 0) + 1);
    });
    await page.goto('/#/');
    await parentSignIn(page);
    await page.getByRole('button', { name: 'Send the prompt' }).click();
    await expect(page.getByRole('heading', { name: 'Payment received' })).toBeVisible();
    await officeSignIn(page, 'bursar', '/office/reports');
    await expect(page.getByRole('heading', { name: /Fee balances/ })).toBeVisible();
    await page.goto('/#/office/payments');
    await expect(page.getByRole('heading', { name: 'Payments' }).first()).toBeVisible();

    const local = new URL(baseURL as string).host;
    expect([...hosts.keys()].sort()).toEqual([local, MOCK_HOST].sort());
    expect(gw.callsTo(MOCK_HOST).length).toBeGreaterThan(0);
    const cspOk = await page.evaluate(
      () =>
        document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '',
    );
    mkdirSync('docs/measurements', { recursive: true });
    writeFileSync(
      'docs/measurements/hosts.txt',
      [
        'Hosts contacted by a browser session that opens the home page, signs in as a parent, pays KES 1,000 through the mock gateway,',
        'signs in as the bursar and opens the class report and the payments list. Logged by e2e/privacy.spec.ts.',
        '',
        ...[...hosts]
          .sort()
          .map(
            ([h, n]) =>
              `${h === local ? `${h} (this site)` : `${h} (the owner's mock M-Pesa gateway, faked by the test)`}: ${n} requests`,
          ),
        '',
        `Resource types: ${[...types]
          .sort()
          .map(([t, n]) => `${t} ${n}`)
          .join(', ')}`,
        'Fonts, analytics, CDNs and embeds: none requested.',
        '',
        `Content-Security-Policy present in the page (build): ${cspOk ? 'yes' : 'no (dev server only)'}`,
        '',
      ].join('\n'),
    );
  });
});
