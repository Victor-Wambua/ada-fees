import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { recordPayment } from '../src/server/services/payments.ts';
import { fixture, receiptNo, type Fixture } from './helpers.ts';

/** Puts one payment on the books so there are rows in every money table. */
function seedMoney(f: Fixture): void {
  recordPayment(f.ctx, f.bursar, {
    channel: 'paybill',
    provider: 'statement',
    amount: 4000,
    externalId: null,
    mpesaReceipt: receiptNo(),
    payerMasked: null,
    accountRef: '1001',
    guardianId: null,
    requestId: null,
    importId: null,
    receivedAt: f.clock.now(),
    target: { kind: 'students', studentIds: [f.ids.s1], creditStudentId: f.ids.s1 },
  });
}

const TABLES = [
  'payments',
  'allocations',
  'receipts',
  'journal_entries',
  'journal_lines',
  'audit_log',
  'invoices',
  'invoice_lines',
];

describe('append-only tables reject UPDATE and DELETE, whatever the application layer does', () => {
  for (const table of TABLES) {
    test(`${table}: UPDATE and DELETE are refused`, async () => {
      const f = await fixture();
      seedMoney(f);
      assert.throws(() => f.ctx.db.exec(`UPDATE ${table} SET id = id`), /append-only/);
      assert.throws(() => f.ctx.db.exec(`DELETE FROM ${table}`), /append-only/);
      f.close();
    });
  }

  test('a waiver is decided once and its request cannot be edited or deleted', async () => {
    const f = await fixture();
    const db = f.ctx.db;
    const line = db.one<{ id: number }>(
      'SELECT id FROM invoice_lines WHERE student_id = ? LIMIT 1',
      f.ids.s2,
    ) as { id: number };
    db.run(
      `INSERT INTO waivers (student_id, invoice_line_id, kind, amount, reason, requested_by, requested_at) VALUES (?, ?, 'bursary', 1000, 'a good reason', ?, 1)`,
      f.ids.s2,
      line.id,
      (f.bursar as { id: number }).id,
    );
    assert.throws(() => db.exec('UPDATE waivers SET amount = 9999'), /decided once/);
    assert.throws(() => db.exec('DELETE FROM waivers'), /cannot be deleted/);
    // The database itself refuses the requester as the decider.
    assert.throws(
      () =>
        db.run(
          `UPDATE waivers SET status = 'approved', decided_by = ?, decided_at = 2`,
          (f.bursar as { id: number }).id,
        ),
      /CHECK constraint/,
    );
    db.run(
      `UPDATE waivers SET status = 'approved', decided_by = ?, decided_at = 2`,
      (f.approver as { id: number }).id,
    );
    assert.throws(() => db.exec(`UPDATE waivers SET status = 'rejected'`), /decided once/);
    f.close();
  });
});

describe('receipt numbers cannot have a gap or a repeat', () => {
  test('the next number must be exactly max + 1', async () => {
    const f = await fixture();
    seedMoney(f);
    const db = f.ctx.db;
    const pay = db.one<{ id: number }>('SELECT id FROM payments LIMIT 1') as { id: number };
    assert.throws(
      () =>
        db.run(
          `INSERT INTO receipts (number, payment_id, issued_at, snapshot) VALUES (5, ?, 1, '{}')`,
          pay.id,
        ),
      /without a gap/,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO receipts (number, payment_id, issued_at, snapshot) VALUES (1, ?, 1, '{}')`,
          pay.id,
        ),
      /without a gap|UNIQUE/,
    );
    f.close();
  });

  test('a rolled-back payment does not consume a receipt number', async () => {
    const f = await fixture();
    assert.throws(() =>
      f.ctx.db.tx(() => {
        seedMoney(f);
        throw new Error('boom');
      }),
    );
    seedMoney(f);
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT MAX(number) AS n FROM receipts')?.n, 1);
    f.close();
  });
});

describe('journal and balance constraints', () => {
  test('an entry cannot take more than its declared total on either side', async () => {
    const f = await fixture();
    const db = f.ctx.db;
    const id = db.run(
      `INSERT INTO journal_entries (kind, ref_type, ref_id, memo, total, created_at, created_by) VALUES ('t', 't', 1, 'm', 100, 1, 'x')`,
    ).lastId;
    db.run(`INSERT INTO journal_lines (entry_id, account, debit) VALUES (?, '1000', 100)`, id);
    assert.throws(
      () => db.run(`INSERT INTO journal_lines (entry_id, account, debit) VALUES (?, '1000', 1)`, id),
      /more than its total/,
    );
    assert.throws(
      () =>
        db.run(`INSERT INTO journal_lines (entry_id, account, debit, credit) VALUES (?, '1100', 1, 1)`, id),
      /more than its total|CHECK constraint/,
    );
    f.close();
  });

  test('a line cannot be over-allocated, so a balance cannot go below zero', async () => {
    const f = await fixture();
    const db = f.ctx.db;
    const line = db.one<{ id: number; amount: number }>(
      'SELECT id, amount FROM invoice_lines WHERE student_id = ? LIMIT 1',
      f.ids.s2,
    ) as { id: number; amount: number };
    db.run(
      `INSERT INTO payments (channel, provider, amount, mpesa_receipt, received_at, created_at) VALUES ('paybill', 'statement', ?, 'OVERPAY001', 1, 1)`,
      line.amount + 1,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO allocations (payment_id, student_id, invoice_line_id, kind, amount, created_at) VALUES (1, ?, ?, 'fee', ?, 1)`,
          f.ids.s2,
          line.id,
          line.amount + 1,
        ),
      /below zero/,
    );
    f.close();
  });

  test('a credit cannot be spent twice', async () => {
    const f = await fixture();
    const db = f.ctx.db;
    const line = db.one<{ id: number }>(
      'SELECT id FROM invoice_lines WHERE student_id = ? LIMIT 1',
      f.ids.s2,
    ) as { id: number };
    db.run(
      `INSERT INTO payments (channel, provider, amount, mpesa_receipt, received_at, created_at) VALUES ('paybill', 'statement', 100, 'CREDIT00001', 1, 1)`,
    );
    db.run(
      `INSERT INTO allocations (payment_id, student_id, kind, amount, created_at) VALUES (1, ?, 'credit', 100, 1)`,
      f.ids.s2,
    );
    db.run(
      `INSERT INTO credit_applications (student_id, invoice_line_id, amount, created_at) VALUES (?, ?, 100, 1)`,
      f.ids.s2,
      line.id,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO credit_applications (student_id, invoice_line_id, amount, created_at) VALUES (?, ?, 1, 1)`,
          f.ids.s2,
          line.id,
        ),
      /credit would go below zero/,
    );
    f.close();
  });

  test('allocation rows are either a positive payment row or a negative reversal that points at one', async () => {
    const f = await fixture();
    const db = f.ctx.db;
    db.run(
      `INSERT INTO payments (channel, provider, amount, mpesa_receipt, received_at, created_at) VALUES ('paybill', 'statement', 100, 'ALLOC000001', 1, 1)`,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO allocations (payment_id, student_id, kind, amount, created_at) VALUES (1, ?, 'credit', -5, 1)`,
          f.ids.s1,
        ),
      /CHECK constraint/,
    );
    assert.throws(
      () =>
        db.run(
          `INSERT INTO allocations (payment_id, student_id, kind, amount, created_at) VALUES (1, ?, 'credit', 0, 1)`,
          f.ids.s1,
        ),
      /CHECK constraint/,
    );
    f.close();
  });

  test('money columns accept whole shillings only: a fraction cannot be stored as an amount', async () => {
    const f = await fixture();
    assert.throws(
      () =>
        f.ctx.db.run(
          `INSERT INTO payments (channel, provider, amount, mpesa_receipt, received_at, created_at) VALUES ('paybill', 'statement', 10.5, 'FRACTION001', 1, 1)`,
        ),
      /cannot store REAL value in INTEGER column|CHECK constraint|datatype/i,
    );
    f.close();
  });
});
