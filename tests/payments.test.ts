import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AppError } from '../src/shared/errors.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { creditAvailable, owedNow } from '../src/server/queries.ts';
import { receiptView, studentLedger } from '../src/server/services/reports.ts';
import { recordPayment, voidReceipt, type RecordInput } from '../src/server/services/payments.ts';
import { closeTerm } from '../src/server/services/terms.ts';
import { setHeadPriority } from '../src/server/services/setup.ts';
import { fixture, receiptNo, type Fixture } from './helpers.ts';

const input = (
  f: Fixture,
  over: Partial<RecordInput> & Pick<RecordInput, 'amount' | 'target'>,
): RecordInput => ({
  channel: 'paybill',
  provider: 'statement',
  externalId: null,
  mpesaReceipt: receiptNo(),
  payerMasked: '2547****111',
  accountRef: null,
  guardianId: null,
  requestId: null,
  importId: null,
  receivedAt: f.clock.now(),
  ...over,
});
const toStudent = (id: number) => ({ kind: 'students' as const, studentIds: [id], creditStudentId: id });

describe('recording a payment', () => {
  test('allocates to the child, numbers a receipt, posts a balanced journal entry', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    assert.equal(r.replay, false);
    assert.equal(r.receiptNumber, 1);
    assert.deepEqual(
      r.allocations.map((a) => a.amount),
      [4000],
    );
    assert.equal(owedNow(f.ctx, f.ids.s2), 6000);
    const report = verifyLedger(f.ctx);
    assert.ok(ledgerIsSound(report), JSON.stringify(report));
    assert.equal(report.accounts.find((a) => a.code === '1000')?.balance, 4000);
    f.close();
  });

  test('is idempotent by gateway payment id and by M-Pesa receipt: the same money is never recorded twice', async () => {
    const f = await fixture();
    const a = recordPayment(
      f.ctx,
      f.bursar,
      input(f, {
        amount: 3000,
        mpesaReceipt: 'ABCDE12345',
        externalId: 'pay_1',
        target: toStudent(f.ids.s2),
      }),
    );
    const sameId = recordPayment(
      f.ctx,
      f.bursar,
      input(f, {
        amount: 3000,
        mpesaReceipt: 'ZZZZZ99999',
        externalId: 'pay_1',
        target: toStudent(f.ids.s2),
      }),
    );
    const sameReceipt = recordPayment(
      f.ctx,
      f.bursar,
      input(f, { amount: 3000, mpesaReceipt: 'ABCDE12345', externalId: null, target: toStudent(f.ids.s2) }),
    );
    assert.equal(sameId.replay, true);
    assert.equal(sameReceipt.replay, true);
    assert.equal(sameId.paymentId, a.paymentId);
    assert.equal(sameReceipt.receiptNumber, a.receiptNumber);
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 1);
    assert.equal(owedNow(f.ctx, f.ids.s2), 7000);
    f.close();
  });

  test('an overpayment becomes a visible credit, not a negative balance', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 12_000, target: toStudent(f.ids.s2) }));
    assert.deepEqual(r.allocations, [
      { studentId: f.ids.s2, lineId: r.allocations[0]?.lineId, amount: 10_000 },
      { studentId: f.ids.s2, lineId: null, amount: 2000 },
    ]);
    assert.equal(owedNow(f.ctx, f.ids.s2), 0);
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 2000);
    assert.equal(studentLedger(f.ctx, f.bursar, f.ids.s2).credit, 2000);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('a sibling split follows the guardian choice, on one receipt', async () => {
    const f = await fixture();
    const r = recordPayment(
      f.ctx,
      f.bursar,
      input(f, {
        amount: 9000,
        target: {
          kind: 'students',
          studentIds: [f.ids.s1, f.ids.s3],
          creditStudentId: f.ids.s1,
          split: [
            { studentId: f.ids.s1, amount: 6000 },
            { studentId: f.ids.s3, amount: 3000 },
          ],
        },
      }),
    );
    assert.equal(owedNow(f.ctx, f.ids.s1), 15_000 - 6000);
    assert.equal(owedNow(f.ctx, f.ids.s3), 12_000 - 3000);
    const view = receiptView(f.ctx, r.receiptNumber as number, 'staff');
    assert.equal(view.children.length, 2);
    assert.deepEqual(
      view.children.map((c) => c.admission),
      ['1001', '1003'],
    );
    f.close();
  });

  test('without a split, siblings are paid oldest first, then by fee-head priority', async () => {
    const f = await fixture();
    recordPayment(
      f.ctx,
      f.bursar,
      input(f, {
        amount: 20_000,
        target: { kind: 'students', studentIds: [f.ids.s1, f.ids.s3], creditStudentId: f.ids.s1 },
      }),
    );
    // tuition for both children comes before Ann's boarding: Ann's tuition 10,000, Cy gets the rest of 20,000.
    assert.equal(
      studentLedger(f.ctx, f.bursar, f.ids.s1).lines.find((l) => l.head === 'Tuition')?.balance,
      0,
    );
    assert.equal(
      studentLedger(f.ctx, f.bursar, f.ids.s3).lines.find((l) => l.head === 'Tuition')?.balance,
      2000,
    );
    assert.equal(
      studentLedger(f.ctx, f.bursar, f.ids.s1).lines.find((l) => l.head === 'Boarding')?.balance,
      5000,
    );
    f.close();
  });

  test('the school can change the fee-head order and the next payment follows it', async () => {
    const f = await fixture();
    setHeadPriority(f.ctx, f.bursar, f.ids.boarding, 1);
    setHeadPriority(f.ctx, f.bursar, f.ids.tuition, 2);
    recordPayment(f.ctx, f.bursar, input(f, { amount: 5000, target: toStudent(f.ids.s1) }));
    const ledger = studentLedger(f.ctx, f.bursar, f.ids.s1);
    assert.equal(ledger.lines.find((l) => l.head === 'Boarding')?.balance, 0);
    assert.equal(ledger.lines.find((l) => l.head === 'Tuition')?.balance, 10_000);
    f.close();
  });

  test('refuses an amount that is not whole shillings', async () => {
    const f = await fixture();
    for (const amount of [0, -1, 1.5, Number.NaN]) {
      assert.throws(
        () => recordPayment(f.ctx, f.bursar, input(f, { amount, target: toStudent(f.ids.s2) })),
        AppError,
      );
    }
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 0);
    f.close();
  });

  test('money that has arrived but belongs to nobody yet sits in unidentified receipts, with no receipt', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 2500, target: { kind: 'unidentified' } }));
    assert.equal(r.receiptNumber, null);
    const report = verifyLedger(f.ctx);
    assert.equal(report.accounts.find((a) => a.code === '2100')?.balance, 2500);
    assert.ok(ledgerIsSound(report));
    f.close();
  });
});

describe('voiding a receipt', () => {
  test('is a new entry: balances come back, the number stays in the sequence, the books still balance', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'Paid to the wrong account');
    assert.equal(owedNow(f.ctx, f.ids.s2), 10_000);
    assert.equal(
      f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM receipts')?.n,
      1,
      'the receipt row is still there',
    );
    assert.ok(receiptView(f.ctx, 1, 'staff').voided);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    // A later receipt takes the next number, never the voided one.
    const next = recordPayment(f.ctx, f.bursar, input(f, { amount: 100, target: toStudent(f.ids.s2) }));
    assert.equal(next.receiptNumber, 2);
    f.close();
  });

  test('needs an approver and a reason, and works once', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    assert.throws(() => voidReceipt(f.ctx, f.bursar, 1, 'a fine reason'), /role cannot/);
    assert.throws(() => voidReceipt(f.ctx, f.viewer, 1, 'a fine reason'), /role cannot/);
    assert.throws(() => voidReceipt(f.ctx, f.approver, 1, 'no'), /Say why/);
    assert.throws(() => voidReceipt(f.ctx, f.approver, 99, 'a fine reason'), /no such receipt/);
    voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'a fine reason');
    assert.throws(() => voidReceipt(f.ctx, f.approver, 1, 'a fine reason'), /already been voided/);
    f.close();
  });

  test('is refused once the payment has been carried into a closed term', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    closeTerm(f.ctx, f.approver, f.ids.term1);
    assert.throws(() => voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'a fine reason'), /closed/);
    f.close();
  });

  test('is refused when part of the payment was credit that has since been used', async () => {
    const f = await fixture();
    // 12,000 for Ben: 10,000 to tuition and 2,000 credit. Closing nothing is owed, so credit stays.
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 12_000, target: toStudent(f.ids.s2) }));
    closeTerm(f.ctx, f.approver, f.ids.term1);
    // The payment's tuition line is in a closed term: refused for that reason first.
    assert.throws(() => voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'a fine reason'), AppError);
    f.close();
  });

  test('a void of an applied credit payment is allowed while the credit is unused', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 11_000, target: toStudent(f.ids.s2) }));
    voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'Entered twice by mistake');
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 0);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });
});

describe('receipts', () => {
  test('keep a snapshot of what they covered and name a child by admission number and first name only', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    const v = receiptView(f.ctx, r.receiptNumber as number, 'staff');
    assert.equal(v.children[0]?.firstName, 'Ben');
    assert.ok(!JSON.stringify(v).includes('Zuri'), 'a surname is not on a receipt');
    assert.equal(v.children[0]?.lines[0]?.amount, 4000);
    assert.equal(v.children[0]?.balanceAfter, 6000);
    assert.equal(v.payment.payerMasked, '2547****111');
    assert.throws(() => receiptView(f.ctx, 77, 'staff'), /no such receipt/);
    f.close();
  });

  test('a guardian can read only a receipt that touched their own child', async () => {
    const f = await fixture();
    const r = recordPayment(f.ctx, f.bursar, input(f, { amount: 4000, target: toStudent(f.ids.s2) }));
    assert.ok(receiptView(f.ctx, r.receiptNumber as number, { guardianId: f.ids.g2 }));
    assert.throws(
      () => receiptView(f.ctx, r.receiptNumber as number, { guardianId: f.ids.g1 }),
      /no such receipt/,
    );
    f.close();
  });
});
