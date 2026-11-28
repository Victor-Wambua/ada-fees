import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { owedNow } from '../src/server/queries.ts';
import { recordPayment } from '../src/server/services/payments.ts';
import { closeTerm } from '../src/server/services/terms.ts';
import { decideWaiver, listWaivers, requestWaiver } from '../src/server/services/waivers.ts';
import { studentLedger } from '../src/server/services/reports.ts';
import { createUser } from '../src/server/services/auth.ts';
import { fixture, receiptNo, type Fixture } from './helpers.ts';

const lineOf = (f: Fixture, studentId: number, headId = f.ids.tuition) =>
  (
    f.ctx.db.one<{ id: number }>(
      'SELECT id FROM invoice_lines WHERE student_id = ? AND fee_head_id = ?',
      studentId,
      headId,
    ) as { id: number }
  ).id;

describe('bursaries and waivers', () => {
  test('a request changes nothing until an approver agrees; then it shows as its own line and its own journal entry', async () => {
    const f = await fixture();
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: lineOf(f, f.ids.s2),
      kind: 'bursary',
      amount: 4000,
      reason: 'Board bursary for the term',
    });
    assert.equal(owedNow(f.ctx, f.ids.s2), 10_000, 'a request never reduces an invoice');
    assert.equal(listWaivers(f.ctx, f.viewer, 'requested').length, 1);
    decideWaiver(f.ctx, f.approver, id, 'approve', 'Agreed');
    assert.equal(owedNow(f.ctx, f.ids.s2), 6000);
    const ledger = studentLedger(f.ctx, f.viewer, f.ids.s2);
    assert.equal(ledger.lines.find((l) => l.head === 'Tuition')?.waived, 4000);
    assert.equal(ledger.waivers[0]?.status, 'approved');
    assert.equal(ledger.waivers[0]?.decider, 'approver');
    const report = verifyLedger(f.ctx);
    assert.equal(report.accounts.find((a) => a.code === '5000')?.balance, 4000);
    assert.ok(ledgerIsSound(report));
    f.close();
  });

  test('only a bursar asks and only an approver decides; nobody decides their own request', async () => {
    const f = await fixture();
    const line = lineOf(f, f.ids.s2);
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.approver, {
          invoiceLineId: line,
          kind: 'waiver',
          amount: 100,
          reason: 'a good reason',
        }),
      /role cannot/,
    );
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.viewer, {
          invoiceLineId: line,
          kind: 'waiver',
          amount: 100,
          reason: 'a good reason',
        }),
      /role cannot/,
    );
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: line,
      kind: 'waiver',
      amount: 100,
      reason: 'a good reason',
    });
    assert.throws(() => decideWaiver(f.ctx, f.bursar, id, 'approve', ''), /role cannot/);
    assert.throws(() => decideWaiver(f.ctx, f.viewer, id, 'approve', ''), /role cannot/);
    // A second user who is both a bursar and, by promotion, an approver still cannot decide their own request.
    f.ctx.db.run(`UPDATE users SET role = 'approver' WHERE id = ?`, (f.bursar as { id: number }).id);
    const asApprover = { ...f.bursar, role: 'approver' } as typeof f.approver;
    assert.throws(
      () => decideWaiver(f.ctx, asApprover, id, 'approve', ''),
      /someone other than the person who made it/,
    );
    f.close();
  });

  test('refuses invalid requests: amount above the balance, no reason, wrong kind, a missing line', async () => {
    const f = await fixture();
    const line = lineOf(f, f.ids.s2);
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.bursar, {
          invoiceLineId: line,
          kind: 'waiver',
          amount: 10_001,
          reason: 'a good reason',
        }),
      /more than the KES 10,000 still owed/,
    );
    assert.throws(
      () => requestWaiver(f.ctx, f.bursar, { invoiceLineId: line, kind: 'waiver', amount: 100, reason: 'x' }),
      /Say why/,
    );
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.bursar, {
          invoiceLineId: line,
          kind: 'gift',
          amount: 100,
          reason: 'a good reason',
        }),
      /bursary or waiver/,
    );
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.bursar, {
          invoiceLineId: line,
          kind: 'waiver',
          amount: 100.5,
          reason: 'a good reason',
        }),
      /whole number/,
    );
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.bursar, {
          invoiceLineId: 9999,
          kind: 'waiver',
          amount: 100,
          reason: 'a good reason',
        }),
      /does not exist/,
    );
    f.close();
  });

  test('is refused at approval when payments have since made the amount larger than the balance', async () => {
    const f = await fixture();
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: lineOf(f, f.ids.s2),
      kind: 'bursary',
      amount: 6000,
      reason: 'a good reason',
    });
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
    });
    assert.throws(() => decideWaiver(f.ctx, f.approver, id, 'approve', ''), /Only KES 3,000 is still owed/);
    decideWaiver(f.ctx, f.approver, id, 'reject', 'Balance is now lower than the request');
    assert.equal(owedNow(f.ctx, f.ids.s2), 3000);
    f.close();
  });

  test('is decided once; a rejection needs a note and changes nothing', async () => {
    const f = await fixture();
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: lineOf(f, f.ids.s2),
      kind: 'waiver',
      amount: 500,
      reason: 'a good reason',
    });
    assert.throws(() => decideWaiver(f.ctx, f.approver, id, 'reject', ''), /Say why/);
    decideWaiver(f.ctx, f.approver, id, 'reject', 'Not covered by policy');
    assert.throws(() => decideWaiver(f.ctx, f.approver, id, 'approve', ''), /already rejected/);
    assert.equal(owedNow(f.ctx, f.ids.s2), 10_000);
    assert.throws(() => decideWaiver(f.ctx, f.approver, 999, 'approve', ''), /does not exist/);
    assert.throws(() => decideWaiver(f.ctx, f.approver, id, 'maybe' as 'approve', ''), /approve or reject/);
    f.close();
  });

  test('two approvers acting at once: one wins, the other is told it was already decided', async () => {
    const f = await fixture();
    const second = {
      kind: 'staff',
      id: await createUser(f.ctx, {
        username: 'approver2',
        displayName: 'Second',
        role: 'approver',
        pin: '123456',
      }),
      name: 'Second',
      role: 'approver',
    } as const;
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: lineOf(f, f.ids.s2),
      kind: 'bursary',
      amount: 3000,
      reason: 'a good reason',
    });
    const results = await Promise.allSettled([
      Promise.resolve().then(() => decideWaiver(f.ctx, f.approver, id, 'approve', '')),
      Promise.resolve().then(() => decideWaiver(f.ctx, second, id, 'approve', '')),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.match(
      String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message),
      /already approved/,
    );
    assert.equal(owedNow(f.ctx, f.ids.s2), 7000, 'the reduction was applied once');
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('cannot be requested or approved on a term that is closed', async () => {
    const f = await fixture();
    const line = lineOf(f, f.ids.s2);
    const id = requestWaiver(f.ctx, f.bursar, {
      invoiceLineId: line,
      kind: 'waiver',
      amount: 500,
      reason: 'a good reason',
    });
    closeTerm(f.ctx, f.approver, f.ids.term1);
    assert.throws(() => decideWaiver(f.ctx, f.approver, id, 'approve', ''), /closed/);
    assert.throws(
      () =>
        requestWaiver(f.ctx, f.bursar, {
          invoiceLineId: line,
          kind: 'waiver',
          amount: 500,
          reason: 'a good reason',
        }),
      /closed/,
    );
    f.close();
  });
});
