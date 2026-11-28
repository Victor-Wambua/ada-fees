import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { AppError } from '../src/shared/errors.ts';
import { verifyAuditChain } from '../src/server/audit.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { importStatement, listExceptions, resolveUnmatched } from '../src/server/services/imports.ts';
import { invoiceTerm } from '../src/server/services/invoicing.ts';
import { recordPayment, voidReceipt } from '../src/server/services/payments.ts';
import { closeTerm } from '../src/server/services/terms.ts';
import { decideWaiver, requestWaiver } from '../src/server/services/waivers.ts';
import { DAY, fixture, receiptNo, type Fixture } from './helpers.ts';

/**
 * The money invariants, checked after random sequences of real operations on a real SQLite database. Each
 * operation may be refused (a business rule said no); what must never happen is a refused or accepted operation
 * leaving the books inconsistent.
 */
type Op =
  | { t: 'pay'; student: number; amount: number }
  | { t: 'payUnknown'; amount: number }
  | { t: 'resolve'; pick: number }
  | { t: 'waiver'; student: number; amount: number; approve: boolean }
  | { t: 'void'; pick: number }
  | { t: 'invoice' }
  | { t: 'close' }
  | { t: 'import'; student: number; amount: number };

const op: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    t: fc.constant('pay' as const),
    student: fc.integer({ min: 0, max: 3 }),
    amount: fc.integer({ min: 1, max: 30_000 }),
  }),
  fc.record({ t: fc.constant('payUnknown' as const), amount: fc.integer({ min: 1, max: 9_000 }) }),
  fc.record({ t: fc.constant('resolve' as const), pick: fc.nat(5) }),
  fc.record({
    t: fc.constant('waiver' as const),
    student: fc.integer({ min: 0, max: 3 }),
    amount: fc.integer({ min: 1, max: 6_000 }),
    approve: fc.boolean(),
  }),
  fc.record({ t: fc.constant('void' as const), pick: fc.nat(8) }),
  fc.record({ t: fc.constant('invoice' as const) }),
  fc.record({ t: fc.constant('close' as const) }),
  fc.record({
    t: fc.constant('import' as const),
    student: fc.integer({ min: 0, max: 3 }),
    amount: fc.integer({ min: 1, max: 12_000 }),
  }),
);

function run(f: Fixture, o: Op): void {
  const { ctx, ids } = f;
  const students = [ids.s1, ids.s2, ids.s3, ids.s4];
  f.clock.advance(60_000);
  const pay = (studentIds: number[], amount: number, target: 'known' | 'unknown') =>
    recordPayment(ctx, f.bursar, {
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
      receivedAt: f.clock.now(),
      target:
        target === 'known'
          ? { kind: 'students', studentIds, creditStudentId: studentIds[0] as number }
          : { kind: 'unidentified' },
    });
  switch (o.t) {
    case 'pay':
      pay([students[o.student] as number], o.amount, 'known');
      break;
    case 'payUnknown': {
      pay([], o.amount, 'unknown');
      break;
    }
    case 'resolve': {
      const open = ctx.db.all<{ id: number }>(
        `SELECT id FROM exceptions WHERE status = 'open' AND kind = 'unmatched_account'`,
      );
      const unidentified = ctx.db.all<{ id: number }>(
        `SELECT p.id FROM payments p WHERE NOT EXISTS (SELECT 1 FROM allocations a WHERE a.payment_id = p.id)`,
      );
      // Make an exception for the oldest unidentified payment if the random ops created one without it.
      if (open.length === 0 && unidentified.length > 0) {
        ctx.db.run(
          `INSERT INTO exceptions (kind, payment_id, detail, created_at) VALUES ('unmatched_account', ?, 'x', ?)`,
          (unidentified[0] as { id: number }).id,
          f.clock.now(),
        );
      }
      const ex = ctx.db.all<{ id: number }>(
        `SELECT id FROM exceptions WHERE status = 'open' AND kind = 'unmatched_account'`,
      );
      if (ex.length > 0)
        resolveUnmatched(
          ctx,
          f.bursar,
          (ex[o.pick % ex.length] as { id: number }).id,
          students[o.pick % 4] as number,
        );
      break;
    }
    case 'waiver': {
      const line = ctx.db.one<{ id: number }>(
        `SELECT b.line_id AS id FROM line_balances b JOIN terms t ON t.id = b.term_id AND t.status = 'open' WHERE b.student_id = ? ORDER BY b.line_id LIMIT 1`,
        students[o.student] as number,
      );
      if (!line) break;
      const id = requestWaiver(ctx, f.bursar, {
        invoiceLineId: line.id,
        kind: 'bursary',
        amount: o.amount,
        reason: 'random bursary',
      });
      if (o.approve) decideWaiver(ctx, f.approver, id, 'approve', '');
      break;
    }
    case 'void': {
      const receipts = ctx.db.all<{ number: number }>('SELECT number FROM receipts ORDER BY number');
      if (receipts.length > 0)
        voidReceipt(
          ctx,
          f.approver,
          (receipts[o.pick % receipts.length] as { number: number }).number,
          'random void',
        );
      break;
    }
    case 'invoice': {
      const open = ctx.db.one<{ id: number }>(`SELECT id FROM terms WHERE status = 'open'`);
      if (open) invoiceTerm(ctx, f.bursar, open.id);
      break;
    }
    case 'close': {
      const open = ctx.db.one<{ id: number }>(`SELECT id FROM terms WHERE status = 'open'`);
      if (open) closeTerm(ctx, f.approver, open.id);
      f.clock.advance(DAY);
      break;
    }
    case 'import': {
      const csv = `Receipt No.,Completion Time,Transaction Status,Paid In,A/C No.\n${receiptNo()},2026-11-28 09:00,Completed,"${o.amount}",${1001 + o.student}\n`;
      importStatement(ctx, f.bursar, { filename: 'r.csv', text: csv });
      break;
    }
  }
}

export function checkInvariants(f: Fixture): void {
  const db = f.ctx.db;
  const q = <T>(sql: string): T[] => db.all<T>(sql);

  // 1. For every payment: allocations sum to the amount, or (voided) to zero. Unidentified: none.
  for (const p of q<{ id: number; amount: number; sum: number; n: number; voided: number }>(
    `SELECT p.id, p.amount, COALESCE((SELECT SUM(amount) FROM allocations WHERE payment_id = p.id), 0) AS sum,
            (SELECT COUNT(*) FROM allocations WHERE payment_id = p.id) AS n,
            EXISTS (SELECT 1 FROM receipts r JOIN receipt_voids v ON v.receipt_id = r.id WHERE r.payment_id = p.id) AS voided FROM payments p`,
  )) {
    if (p.n === 0) continue; // unidentified
    assert.equal(
      p.sum,
      p.voided ? 0 : p.amount,
      `payment ${p.id}: allocations must sum to the payment (or to zero if voided)`,
    );
  }
  // 2. No balance below zero; balance = invoiced - allocated - credit applied - waived - carried.
  for (const l of q<{
    line_id: number;
    invoiced: number;
    allocated: number;
    credit_applied: number;
    waived: number;
    carried: number;
  }>('SELECT * FROM line_balances')) {
    assert.ok(
      l.invoiced - l.allocated - l.credit_applied - l.waived - l.carried >= 0,
      `line ${l.line_id} went below zero`,
    );
  }
  // 3. Credit pools are never negative.
  for (const c of q<{ student_id: number; available: number }>('SELECT * FROM credit_pool'))
    assert.ok(c.available >= 0, `credit for ${c.student_id}`);
  // 4. Receipt numbers are 1..n with no gaps and no repeats.
  const nums = q<{ number: number }>('SELECT number FROM receipts ORDER BY number').map((r) => r.number);
  assert.deepEqual(
    nums,
    nums.map((_, i) => i + 1),
  );
  // 5. Every payment is recorded once.
  assert.equal(
    q<{ n: number }>(
      'SELECT COUNT(*) AS n FROM (SELECT mpesa_receipt FROM payments GROUP BY mpesa_receipt HAVING COUNT(*) > 1)',
    )[0]?.n,
    0,
  );
  // 6. The journal balances, and agrees with the tables it describes.
  const report = verifyLedger(f.ctx);
  assert.ok(ledgerIsSound(report), JSON.stringify(report));
  // 7. The audit chain is intact.
  assert.equal(verifyAuditChain(f.ctx), null);
  // 8. A closed term has nothing owed on any line (it was all carried or paid).
  assert.equal(
    q<{ n: number }>(
      `SELECT COUNT(*) AS n FROM line_balances b JOIN terms t ON t.id = b.term_id WHERE t.status = 'closed' AND b.invoiced - b.allocated - b.credit_applied - b.waived - b.carried > 0`,
    )[0]?.n,
    0,
  );
}

test('property: after any sequence of operations the books are consistent', async () => {
  // Two terms exist in the fixture, so a close can happen once. Each run builds its own database.
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 16 }), async (ops) => {
      const f = await fixture();
      try {
        for (const o of ops) {
          try {
            run(f, o);
          } catch (err) {
            // A business rule may refuse an operation. An 'invariant' refusal means the code tried to break the books
            // and a safety net caught it: that is a bug, not a refusal.
            if (!(err instanceof AppError) || err.code === 'invariant') throw err;
          }
          checkInvariants(f);
        }
      } finally {
        f.close();
      }
    }),
    { numRuns: 120 },
  );
});

test('the exceptions list never shows a payment twice', async () => {
  const f = await fixture();
  importStatement(f.ctx, f.bursar, {
    filename: 'a.csv',
    text: `Receipt No.,Completion Time,Paid In,A/C No.\nABC1234567,2026-11-28 09:00,500,9999\n`,
  });
  importStatement(f.ctx, f.bursar, {
    filename: 'a.csv',
    text: `Receipt No.,Completion Time,Paid In,A/C No.\nABC1234567,2026-11-28 09:00,500,9999\n`,
  });
  assert.equal(listExceptions(f.ctx, f.bursar).length, 1);
  f.close();
});
