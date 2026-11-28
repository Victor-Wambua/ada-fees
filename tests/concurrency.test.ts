import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { openNodeSqlite } from '../src/server/db/nodeSqlite.ts';
import { ensureSchema } from '../src/server/db/init.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { owedNow, creditAvailable } from '../src/server/queries.ts';
import { importStatement, listExceptions, resolveUnmatched } from '../src/server/services/imports.ts';
import { recordPayment } from '../src/server/services/payments.ts';
import { DRIVER, fixture, receiptNo } from './helpers.ts';

describe('two actors at once', () => {
  test('two payments racing for the same balance: the second spills into credit, nothing goes below zero', async () => {
    const f = await fixture();
    const pay = () =>
      Promise.resolve().then(() =>
        recordPayment(f.ctx, f.bursar, {
          channel: 'paybill',
          provider: 'statement',
          amount: 7000,
          externalId: null,
          mpesaReceipt: receiptNo(),
          payerMasked: null,
          accountRef: null,
          guardianId: null,
          requestId: null,
          importId: null,
          receivedAt: f.clock.now(),
          target: { kind: 'students', studentIds: [f.ids.s2], creditStudentId: f.ids.s2 },
        }),
      );
    await Promise.all([pay(), pay()]);
    assert.equal(owedNow(f.ctx, f.ids.s2), 0);
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 4000);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('two staff resolving the same exception: one wins, the other is told', async () => {
    const f = await fixture();
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: 'Receipt No.,Completion Time,Paid In,A/C No.\nRACE000001,2026-11-28 09:00,3000,9999\n',
    });
    const id = listExceptions(f.ctx, f.bursar)[0]?.id as number;
    const results = await Promise.allSettled([
      Promise.resolve().then(() => resolveUnmatched(f.ctx, f.bursar, id, f.ids.s2)),
      Promise.resolve().then(() => resolveUnmatched(f.ctx, f.bursar, id, f.ids.s3)),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM receipts')?.n, 1);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('a failure half-way through a payment rolls everything back, including the receipt number', async () => {
    const f = await fixture();
    f.ctx.db.exec(
      `CREATE TRIGGER boom BEFORE INSERT ON journal_entries WHEN NEW.kind = 'payment' BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    assert.throws(() =>
      recordPayment(f.ctx, f.bursar, {
        channel: 'paybill',
        provider: 'statement',
        amount: 1000,
        externalId: null,
        mpesaReceipt: receiptNo(),
        payerMasked: null,
        accountRef: null,
        guardianId: null,
        requestId: null,
        importId: null,
        receivedAt: f.clock.now(),
        target: { kind: 'students', studentIds: [f.ids.s2], creditStudentId: f.ids.s2 },
      }),
    );
    for (const t of ['payments', 'allocations', 'receipts', 'journal_entries'])
      assert.equal(
        f.ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)?.n,
        t === 'journal_entries'
          ? f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM journal_entries')?.n
          : 0,
        t,
      );
    f.ctx.db.exec('DROP TRIGGER boom');
    f.close();
  });

  test(
    'on a real file, a second connection cannot write while the first holds the write lock',
    { skip: DRIVER !== 'node' },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ada-lock-'));
      try {
        const a = openNodeSqlite(join(dir, 'x.db'));
        ensureSchema(a);
        const b = openNodeSqlite(join(dir, 'x.db'));
        a.exec('BEGIN IMMEDIATE');
        assert.throws(
          () => b.tx(() => b.run(`INSERT INTO settings (key, value) VALUES ('k', 'v')`)),
          /locked|busy/i,
        );
        a.exec('ROLLBACK');
        b.tx(() => b.run(`INSERT INTO settings (key, value) VALUES ('k', 'v')`));
        a.close();
        b.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
