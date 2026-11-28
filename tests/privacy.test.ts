import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { guardianLogin } from '../src/server/services/auth.ts';
import { startPayment, refreshRequest } from '../src/server/services/guardian.ts';
import {
  anonymiseStudent,
  eraseGuardian,
  exportStudentData,
  markStudentLeft,
} from '../src/server/services/privacy.ts';
import { recordPayment } from '../src/server/services/payments.ts';
import {
  classBalanceReport,
  receiptView,
  reminderDrafts,
  studentLedger,
} from '../src/server/services/reports.ts';
import { fixture, guardianActor, receiptNo } from './helpers.ts';

describe("children's data: collect the minimum", () => {
  test('a student has an admission number, a name, a class and two fee flags, and nothing else', async () => {
    const f = await fixture();
    const cols = (t: string) => f.ctx.db.all<{ name: string }>(`PRAGMA table_info(${t})`).map((c) => c.name);
    assert.deepEqual(cols('students'), [
      'id',
      'admission_no',
      'first_name',
      'last_name',
      'class_id',
      'boarding',
      'transport',
      'status',
      'anonymised',
    ]);
    assert.deepEqual(cols('guardians'), ['id', 'name', 'phone_hash', 'phone_masked', 'erased']);
    const forbidden =
      /photo|image|birth|dob|health|medical|national|id_number|passport|email|address|religion|tribe|ethnic|disab|family|income/i;
    for (const t of f.ctx.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
      for (const c of cols(t.name))
        assert.ok(!forbidden.test(c), `${t.name}.${c} looks like data this app should not hold`);
    }
    f.close();
  });

  test('a full phone number is never stored anywhere, however the guardian pays', async () => {
    const f = await fixture();
    guardianLogin(f.ctx, { admission: '1001', phone: '0700 000 001' });
    const g = guardianActor(f, f.ids.g1);
    const r = await startPayment(f.ctx, g, {
      amount: 1000,
      phone: '0712 345 678',
      provider: 'gateway_mock',
      createKey: 'privacy-key-12345',
    });
    f.mock.settle(f.mock.last().id, {
      status: 'succeeded',
      mpesa_receipt: 'PRIV123456',
      phone_masked: '2547****678',
    });
    f.clock.advance(2000);
    await refreshRequest(f.ctx, g, r.id);
    const numbers = ['700000001', '712345678', '0700000001'];
    for (const t of f.ctx.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
      const dump = JSON.stringify(f.ctx.db.all(`SELECT * FROM ${t.name}`));
      for (const n of numbers) assert.ok(!dump.includes(n), `${n} found in ${t.name}`);
    }
    f.close();
  });

  test('printouts and reminders carry the admission number and first name, never a surname or a full phone number', async () => {
    const f = await fixture();
    recordPayment(f.ctx, f.bursar, {
      channel: 'paybill',
      provider: 'statement',
      amount: 1000,
      externalId: null,
      mpesaReceipt: receiptNo(),
      payerMasked: '2547****111',
      accountRef: null,
      guardianId: null,
      requestId: null,
      importId: null,
      receivedAt: f.clock.now(),
      target: { kind: 'students', studentIds: [f.ids.s2], creditStudentId: f.ids.s2 },
    });
    const printed = JSON.stringify([
      receiptView(f.ctx, 1, 'staff'),
      classBalanceReport(f.ctx, f.viewer, f.ids.form1),
      reminderDrafts(f.ctx, f.bursar),
    ]);
    assert.ok(!printed.includes('Zuri'), 'no surname');
    assert.ok(printed.includes('"Ben"') && printed.includes('1002'));
    const draft = reminderDrafts(f.ctx, f.bursar).find((d) => d.admission === '1002');
    assert.match(
      draft?.text ?? '',
      /Ben \(admission 1002\).*KES 9,000.*paybill 000000, account 1002.*contact the school office/,
    );
    assert.ok(
      !/urgent|immediately|final notice|expelled|sent home|shame/i.test(draft?.text ?? ''),
      'no pressure wording',
    );
    assert.equal(draft?.guardianPhone, '2547****002');
    f.close();
  });
});

describe('deletion and export', () => {
  test('an approver can export what is held about a child; a bursar cannot', async () => {
    const f = await fixture();
    const data = exportStudentData(f.ctx, f.approver, f.ids.s1);
    assert.equal(data.student.firstName, 'Ann');
    assert.deepEqual(
      data.guardians.map((g) => g.phoneMasked),
      ['2547****001'],
    );
    assert.ok(!JSON.stringify(data).includes('phone_hash'));
    assert.throws(() => exportStudentData(f.ctx, f.bursar, f.ids.s1), /role cannot/);
    f.close();
  });

  test('erasing a guardian removes their name, phone hash and masked number and ends their sessions', async () => {
    const f = await fixture();
    const s = guardianLogin(f.ctx, { admission: '1002', phone: '0700000002' });
    eraseGuardian(f.ctx, f.approver, f.ids.g2);
    assert.deepEqual(
      f.ctx.db.one('SELECT name, phone_hash, phone_masked, erased FROM guardians WHERE id = ?', f.ids.g2),
      { name: 'Erased', phone_hash: 'erased', phone_masked: 'erased', erased: 1 },
    );
    assert.equal(
      f.ctx.db.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM sessions WHERE token_hash IS NOT NULL AND guardian_id = ?',
        f.ids.g2,
      )?.n,
      0,
    );
    void s;
    assert.throws(() => eraseGuardian(f.ctx, f.bursar, f.ids.g2), /role cannot/);
    assert.throws(() => eraseGuardian(f.ctx, f.approver, 999), /does not exist/);
    f.close();
  });

  test('only a child who has left can be anonymised, and the money record keeps working', async () => {
    const f = await fixture();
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
    });
    assert.throws(() => anonymiseStudent(f.ctx, f.approver, f.ids.s2), /has left/);
    markStudentLeft(f.ctx, f.bursar, f.ids.s2);
    markStudentLeft(f.ctx, f.bursar, f.ids.s2);
    anonymiseStudent(f.ctx, f.approver, f.ids.s2);
    assert.deepEqual(
      f.ctx.db.one('SELECT first_name, last_name, anonymised FROM students WHERE id = ?', f.ids.s2),
      { first_name: 'Student', last_name: '1002', anonymised: 1 },
    );
    assert.equal(receiptView(f.ctx, 1, 'staff').children[0]?.firstName, 'Student');
    assert.equal(studentLedger(f.ctx, f.viewer, f.ids.s2).student.name, 'Student');
    assert.throws(() => anonymiseStudent(f.ctx, f.bursar, f.ids.s2), /role cannot/);
    f.close();
  });
});
