import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { login, resolveSession } from '../src/server/services/auth.ts';
import { recordPayment } from '../src/server/services/payments.ts';
import { dashboard } from '../src/server/services/reports.ts';
import { startOfNairobiDate } from '../src/shared/time.ts';
import { DAY, fixture, receiptNo, type Fixture } from './helpers.ts';

const pay = (f: Fixture, amount: number, at: number) =>
  recordPayment(f.ctx, f.bursar, {
    channel: 'paybill',
    provider: 'statement',
    amount,
    externalId: null,
    mpesaReceipt: receiptNo(),
    payerMasked: null,
    accountRef: null,
    guardianId: null,
    requestId: null,
    importId: null,
    receivedAt: at,
    target: { kind: 'students', studentIds: [f.ids.s2], creditStudentId: f.ids.s2 },
  });

describe('time', () => {
  test('"today" and "this week" are Nairobi days and weeks, not UTC ones', async () => {
    const f = await fixture();
    const sat = startOfNairobiDate('2026-11-28'); // a Saturday in Nairobi
    f.clock.set(sat + 23 * 3_600_000 + 59 * 60_000); // 23:59 Saturday
    pay(f, 1000, sat + 23 * 3_600_000); // 23:00 Saturday: today
    pay(f, 2000, sat - 1000); // 23:59:59 Friday: not today, but this week (since Monday)
    pay(f, 4000, sat - 6 * DAY - 1000); // before Monday: neither
    const d = dashboard(f.ctx, f.viewer);
    assert.equal(d.asOf, '2026-11-28');
    assert.equal(d.collected.today, 1000);
    assert.equal(d.collected.week, 3000);
    f.clock.set(startOfNairobiDate('2026-11-29') + 60_000); // one minute after Nairobi midnight
    assert.equal(dashboard(f.ctx, f.viewer).asOf, '2026-11-29');
    assert.equal(dashboard(f.ctx, f.viewer).collected.today, 0);
    f.close();
  });

  test('a device clock that is wrong (a year behind) does not break numbering, the books or sign-in', async () => {
    const f = await fixture();
    pay(f, 1000, f.clock.now());
    f.clock.set(f.clock.now() - 365 * DAY);
    const s = await login(f.ctx, 'bursar', '123456');
    assert.ok(resolveSession(f.ctx, s.token, 'staff'));
    const r = pay(f, 500, f.clock.now());
    assert.equal(r.receiptNumber, 2);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('the logic never reads the wall clock: only the injected clock does', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) files.push(p);
      }
    };
    walk('src/domain');
    walk('src/server');
    const allowed = new Set(['src/server/gateway/http.ts']); // takes `now` as a parameter with Date.now as its default
    for (const file of files) {
      if (allowed.has(file)) continue;
      const code = readFileSync(file, 'utf8');
      assert.ok(!/Date\.now\(/.test(code), `${file} calls Date.now()`);
      assert.ok(!/new Date\(\)/.test(code), `${file} calls new Date()`);
    }
  });
});
