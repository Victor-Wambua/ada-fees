import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { importStatement } from '../src/server/services/imports.ts';
import { recordPayment, voidReceipt } from '../src/server/services/payments.ts';
import {
  classBalanceReport,
  dashboard,
  listPayments,
  listStructure,
  listStudents,
  studentLedger,
} from '../src/server/services/reports.ts';
import { closeTerm } from '../src/server/services/terms.ts';
import { fixture, receiptNo, type Fixture } from './helpers.ts';

const pay = (f: Fixture, studentId: number, amount: number, channel: 'paybill' | 'prompt' = 'paybill') =>
  recordPayment(f.ctx, f.bursar, {
    channel,
    provider: channel === 'paybill' ? 'statement' : 'gateway_mock',
    amount,
    externalId: channel === 'prompt' ? `pay_${receiptNo()}` : null,
    mpesaReceipt: receiptNo(),
    payerMasked: null,
    accountRef: null,
    guardianId: null,
    requestId: null,
    importId: null,
    receivedAt: f.clock.now(),
    target: { kind: 'students', studentIds: [studentId], creditStudentId: studentId },
  });

describe('the bursar dashboard', () => {
  test('collected, outstanding, by class, top arrears, channel mix and what needs a person', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 3000);
    pay(f, f.ids.s3, 12_000, 'prompt');
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: 'Receipt No.,Completion Time,Paid In,A/C No.\nDASH000001,2026-11-28 09:00,500,0000\n',
    });
    const d = dashboard(f.ctx, f.viewer);
    assert.equal(d.term?.name, 'Term 1');
    assert.equal(d.invoiced, 49_000);
    assert.equal(d.collected.term, 15_000);
    assert.equal(d.collected.today, 15_500);
    assert.equal(d.outstanding, 49_000 - 15_000);
    assert.equal(d.unidentified, 500);
    assert.deepEqual(
      d.byClass.map((c) => [c.className, c.invoiced, c.paid, c.outstanding]),
      [
        ['Form 1', 25_000, 3000, 22_000],
        ['Form 2', 24_000, 12_000, 12_000],
      ],
    );
    assert.deepEqual(
      d.topArrears.map((t) => t.admission),
      ['1001', '1004', '1002'],
    );
    assert.deepEqual(
      d.channels.map((c) => [c.channel, c.count, c.amount]),
      [
        ['paybill', 2, 3500],
        ['prompt', 1, 12_000],
      ],
    );
    assert.equal(d.exceptionsOpen, 1);
    assert.equal(d.ledger.sound, true);
    f.close();
  });

  test('a voided receipt is not counted as collected', async () => {
    const f = await fixture();
    const r = pay(f, f.ids.s2, 3000);
    voidReceipt(f.ctx, f.approver, r.receiptNumber as number, 'Entered on the wrong child');
    const d = dashboard(f.ctx, f.viewer);
    assert.equal(d.collected.today, 0);
    assert.equal(d.collected.term, 0);
    assert.deepEqual(d.channels, []);
    f.close();
  });

  test('with no open term there are no numbers, not an error', async () => {
    const f = await fixture();
    f.ctx.db.exec(`UPDATE terms SET status = 'upcoming'`);
    const d = dashboard(f.ctx, f.viewer);
    assert.equal(d.term, null);
    assert.equal(d.outstanding, 0);
    f.close();
  });
});

describe('lists and reports', () => {
  test('the class balance report totals add up, and a closed term can still be reported', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 4000);
    const r = classBalanceReport(f.ctx, f.viewer, f.ids.form1);
    assert.deepEqual(
      r.rows.map((x) => [x.admission, x.firstName, x.invoiced, x.paid, x.balance]),
      [
        ['1001', 'Ann', 15_000, 0, 15_000],
        ['1002', 'Ben', 10_000, 4000, 6000],
      ],
    );
    assert.equal(r.totals.balance, 21_000);
    closeTerm(f.ctx, f.approver, f.ids.term1);
    const old = classBalanceReport(f.ctx, f.viewer, f.ids.form1, f.ids.term1);
    assert.equal(old.term.status, 'closed');
    assert.equal(old.totals.balance, 0, 'carried forward');
    assert.throws(() => classBalanceReport(f.ctx, f.viewer, 999), /does not exist/);
    f.close();
  });

  test('student lists filter by class, search and who owes', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 10_000);
    assert.equal(listStudents(f.ctx, f.viewer).length, 4);
    assert.deepEqual(
      listStudents(f.ctx, f.viewer, { classId: f.ids.form1 }).map((s) => s.admission),
      ['1001', '1002'],
    );
    assert.deepEqual(
      listStudents(f.ctx, f.viewer, { q: 'ben' }).map((s) => s.admission),
      ['1002'],
    );
    assert.deepEqual(
      listStudents(f.ctx, f.viewer, { q: '1003' }).map((s) => s.admission),
      ['1003'],
    );
    assert.deepEqual(
      listStudents(f.ctx, f.viewer, { owingOnly: true }).map((s) => s.admission),
      ['1001', '1003', '1004'],
    );
    f.close();
  });

  test('the payments list shows status, receipt and the children it paid; structure lists what is set up', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 1000);
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: 'Receipt No.,Completion Time,Paid In,A/C No.\nLIST000001,2026-11-28 09:00,500,0000\n',
    });
    const list = listPayments(f.ctx, f.viewer);
    assert.deepEqual(list.map((p) => p.status).sort(), ['applied', 'unidentified']);
    assert.deepEqual(list.find((p) => p.status === 'applied')?.admissions, ['1002']);
    assert.equal(listStructure(f.ctx, f.viewer).school?.name, 'Test School');
    f.close();
  });

  test('a student ledger shows every line, the credit and the receipts for that child', async () => {
    const f = await fixture();
    pay(f, f.ids.s2, 11_000);
    const l = studentLedger(f.ctx, f.viewer, f.ids.s2);
    assert.equal(l.credit, 1000);
    assert.equal(l.owed, 0);
    assert.equal(l.receipts[0]?.toThisChild, 11_000);
    assert.throws(() => studentLedger(f.ctx, f.viewer, 999), /does not exist/);
    f.close();
  });
});
