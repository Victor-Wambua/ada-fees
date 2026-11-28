import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AppError } from '../src/shared/errors.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { creditAvailable, owedNow } from '../src/server/queries.ts';
import { invoiceTerm } from '../src/server/services/invoicing.ts';
import { recordPayment } from '../src/server/services/payments.ts';
import { studentLedger } from '../src/server/services/reports.ts';
import { addClass, setFee } from '../src/server/services/setup.ts';
import { closeTerm, closingSummary } from '../src/server/services/terms.ts';
import { fixture, receiptNo, type Fixture } from './helpers.ts';

const pay = (f: Fixture, studentId: number, amount: number) =>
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
    receivedAt: f.clock.now(),
    target: { kind: 'students', studentIds: [studentId], creditStudentId: studentId },
  });

describe('closing a term', () => {
  test('freezes it, carries each balance forward as arrears, opens the next term and keeps a summary', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 4000);
    const summary = closeTerm(f.ctx, f.approver, f.ids.term1);
    assert.equal(summary.termName, 'Term 1');
    assert.equal(summary.nextTermName, 'Term 2');
    assert.equal(summary.totals.invoiced, 15_000 + 10_000 + 12_000 + 12_000);
    assert.equal(summary.totals.paid, 4000);
    assert.equal(summary.totals.carriedForward, 49_000 - 4000);
    assert.equal(summary.studentsCarried, 4);
    assert.deepEqual(closingSummary(f.ctx, f.viewer, f.ids.term1).totals, summary.totals);
    assert.deepEqual(
      f.ctx.db.all<{ name: string; status: string }>('SELECT name, status FROM terms ORDER BY seq'),
      [
        { name: 'Term 1', status: 'closed' },
        { name: 'Term 2', status: 'open' },
      ],
    );
    const ledger = studentLedger(f.ctx, f.viewer, f.ids.s2);
    const old = ledger.lines.filter((l) => l.term === 'Term 1');
    assert.equal(
      old.reduce((a, l) => a + l.balance, 0),
      0,
      'the closed term owes nothing: it was carried',
    );
    const carried = ledger.lines.find((l) => l.kind === 'arrears_bf');
    assert.equal(carried?.invoiced, 6000);
    assert.equal(owedNow(f.ctx, f.ids.s2), 6000);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('needs an approver, an open term, and a next term to carry to', async () => {
    const f = await fixture();
    assert.throws(() => closeTerm(f.ctx, f.bursar, f.ids.term1), /role cannot/);
    assert.throws(() => closeTerm(f.ctx, f.viewer, f.ids.term1), /role cannot/);
    assert.throws(() => closeTerm(f.ctx, f.approver, f.ids.term2), /Only the open term/);
    closeTerm(f.ctx, f.approver, f.ids.term1);
    assert.throws(() => closeTerm(f.ctx, f.approver, f.ids.term1), /Only the open term/);
    assert.throws(() => closeTerm(f.ctx, f.approver, f.ids.term2), /Add the next term/);
    assert.throws(() => closingSummary(f.ctx, f.viewer, f.ids.term2), /not been closed/);
    f.close();
  });

  test('a closed term is frozen at the database: no new lines, allocations, credit or waivers can touch it', async () => {
    const f = await fixture();
    const line = f.ctx.db.one<{ id: number; invoice_id: number }>(
      'SELECT id, invoice_id FROM invoice_lines WHERE student_id = ? LIMIT 1',
      f.ids.s2,
    ) as { id: number; invoice_id: number };
    closeTerm(f.ctx, f.approver, f.ids.term1);
    f.ctx.db.run(
      `INSERT INTO payments (channel, provider, amount, mpesa_receipt, received_at, created_at) VALUES ('paybill', 'statement', 10, 'FROZEN00001', 1, 1)`,
    );
    assert.throws(
      () =>
        f.ctx.db.run(
          `INSERT INTO allocations (payment_id, student_id, invoice_line_id, kind, amount, created_at) VALUES (1, ?, ?, 'fee', 10, 1)`,
          f.ids.s2,
          line.id,
        ),
      /closed/,
    );
    assert.throws(
      () =>
        f.ctx.db.run(
          `INSERT INTO credit_applications (student_id, invoice_line_id, amount, created_at) VALUES (?, ?, 10, 1)`,
          f.ids.s2,
          line.id,
        ),
      /closed/,
    );
    assert.throws(
      () =>
        f.ctx.db.run(
          `INSERT INTO invoice_lines (invoice_id, student_id, term_id, fee_head_id, kind, amount, origin_term_id, created_at) VALUES (?, ?, ?, ?, 'fee', 10, ?, 1)`,
          line.invoice_id,
          f.ids.s2,
          f.ids.term1,
          f.ids.uniform,
          f.ids.term1,
        ),
      /closed/,
    );
    assert.throws(() => invoiceTerm(f.ctx, f.bursar, f.ids.term1), /Only the open term/);
    assert.throws(
      () =>
        setFee(f.ctx, f.bursar, {
          termId: f.ids.term1,
          classId: f.ids.form1,
          feeHeadId: f.ids.tuition,
          amount: 1,
        }),
      /closed/,
    );
    f.close();
  });

  test('a payment confirmed after the close lands on the carried arrears, never on the frozen invoice', async () => {
    const f = await fixture();
    closeTerm(f.ctx, f.approver, f.ids.term1);
    const r = pay(f, f.ids.s2, 4000);
    const ledger = studentLedger(f.ctx, f.viewer, f.ids.s2);
    assert.equal(ledger.lines.find((l) => l.kind === 'arrears_bf')?.paid, 4000);
    assert.equal(
      ledger.lines.filter((l) => l.term === 'Term 1').reduce((a, l) => a + l.paid, 0),
      0,
    );
    assert.equal(r.allocations.length, 1);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('credit is carried too: invoicing the new term applies it to the oldest debt first', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 11_500); // 10,000 tuition + 1,500 credit
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 1500);
    closeTerm(f.ctx, f.approver, f.ids.term1);
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 1500, 'the credit is still there after the close');
    const r = invoiceTerm(f.ctx, f.bursar, f.ids.term2);
    assert.equal(r.creditApplied > 0, true);
    assert.equal(creditAvailable(f.ctx, f.ids.s2), 0);
    assert.equal(owedNow(f.ctx, f.ids.s2), 10_000 - 1500);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('new-term payments pay the carried arrears before the new fees (oldest first)', async () => {
    const f = await fixture();
    closeTerm(f.ctx, f.approver, f.ids.term1);
    invoiceTerm(f.ctx, f.bursar, f.ids.term2);
    pay(f, f.ids.s2, 10_000); // owes 10,000 arrears + 10,000 new tuition
    const ledger = studentLedger(f.ctx, f.viewer, f.ids.s2);
    assert.equal(ledger.lines.find((l) => l.kind === 'arrears_bf')?.balance, 0);
    assert.equal(ledger.lines.find((l) => l.kind === 'fee' && l.term === 'Term 2')?.balance, 10_000);
    f.close();
  });

  test('arrears carry on again through a second close, keeping the earliest origin', async () => {
    const f = await fixture();
    closeTerm(f.ctx, f.approver, f.ids.term1);
    invoiceTerm(f.ctx, f.bursar, f.ids.term2);
    const t3 = f.ctx.db.run(
      `INSERT INTO terms (seq, name, starts_on, ends_on, status) VALUES (3, 'Term 3', '2027-05-03', '2027-08-06', 'upcoming')`,
    ).lastId;
    const summary = closeTerm(f.ctx, f.approver, f.ids.term2);
    assert.equal(summary.totals.invoiced, 49_000);
    assert.equal(summary.totals.broughtForward, 49_000);
    assert.equal(summary.totals.carriedForward, 98_000);
    const carried = f.ctx.db.one<{ origin: string }>(
      `SELECT ot.starts_on AS origin FROM invoice_lines l JOIN terms ot ON ot.id = l.origin_term_id WHERE l.student_id = ? AND l.kind = 'arrears_bf' AND l.term_id = ?`,
      f.ids.s2,
      t3,
    );
    assert.equal(carried?.origin, '2026-09-01');
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });
});

describe('invoicing a term', () => {
  test('is idempotent, and only adds what is missing (a new child, a new fee head)', async () => {
    const f = await fixture();
    const again = invoiceTerm(f.ctx, f.bursar, f.ids.term1);
    assert.deepEqual([again.linesCreated, again.amountInvoiced, again.studentsInvoiced], [0, 0, 0]);
    const { addStudent } = await import('../src/server/services/setup.ts');
    addStudent(f.ctx, f.bursar, {
      admission: '1005',
      firstName: 'Eve',
      lastName: 'Zuri',
      classId: f.ids.form2,
    });
    const third = invoiceTerm(f.ctx, f.bursar, f.ids.term1);
    assert.deepEqual([third.linesCreated, third.amountInvoiced, third.studentsInvoiced], [1, 12_000, 1]);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('a class with no fee structure is named and nobody in it is invoiced', async () => {
    const f = await fixture({ invoice: false });
    const form3 = addClass(f.ctx, f.bursar, { name: 'Form 3', level: 3 });
    const { addStudent } = await import('../src/server/services/setup.ts');
    addStudent(f.ctx, f.bursar, { admission: '1006', firstName: 'Fay', lastName: 'Zuri', classId: form3 });
    const r = invoiceTerm(f.ctx, f.bursar, f.ids.term1);
    assert.deepEqual(r.classesWithoutStructure, ['Form 3']);
    assert.equal(r.studentsInvoiced, 4);
    f.close();
  });

  test('applies each head only to who it is for, and only a bursar may invoice', async () => {
    const f = await fixture({ invoice: false });
    assert.throws(() => invoiceTerm(f.ctx, f.approver, f.ids.term1), /role cannot/);
    invoiceTerm(f.ctx, f.bursar, f.ids.term1);
    assert.equal(
      studentLedger(f.ctx, f.bursar, f.ids.s1).lines.length,
      2,
      'the boarder has tuition and boarding',
    );
    assert.equal(
      studentLedger(f.ctx, f.bursar, f.ids.s2).lines.length,
      1,
      'the day scholar has tuition only',
    );
    assert.throws(() => invoiceTerm(f.ctx, f.bursar, f.ids.term2), /Only the open term/);
    f.close();
  });

  test('refuses a payment amount that is not an AppError-safe number', async () => {
    const f = await fixture();
    assert.throws(() => pay(f, f.ids.s2, 0), AppError);
    f.close();
  });
});
