import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AppError } from '../src/shared/errors.ts';
import {
  addClass,
  addFeeHead,
  addGuardian,
  addStudent,
  addTerm,
  setFee,
  setHeadPriority,
} from '../src/server/services/setup.ts';
import { fixture } from './helpers.ts';

const field = (e: unknown) => (e instanceof AppError ? e.field : undefined);

describe('setting up a school', () => {
  test('terms: need real dates in order, follow the previous term, and have unique names', async () => {
    const f = await fixture();
    for (const [input, fieldName] of [
      [{ name: '', startsOn: '2027-05-01', endsOn: '2027-08-01' }, 'name'],
      [{ name: 'T', startsOn: '2027-5-1', endsOn: '2027-08-01' }, 'startsOn'],
      [{ name: 'T', startsOn: '2027-02-30', endsOn: '2027-08-01' }, 'startsOn'],
      [{ name: 'T', startsOn: '2027-08-01', endsOn: '2027-05-01' }, 'endsOn'],
      [{ name: 'T', startsOn: '2027-04-01', endsOn: '2027-08-01' }, 'startsOn'],
      [{ name: 'Term 2', startsOn: '2027-05-01', endsOn: '2027-08-01' }, 'name'],
    ] as const) {
      assert.throws(
        () => addTerm(f.ctx, f.bursar, input),
        (e) => field(e) === fieldName,
        JSON.stringify(input),
      );
    }
    const id = addTerm(f.ctx, f.bursar, { name: 'Term 3', startsOn: '2027-05-03', endsOn: '2027-08-06' });
    assert.equal(
      f.ctx.db.one<{ status: string }>('SELECT status FROM terms WHERE id = ?', id)?.status,
      'upcoming',
    );
    assert.throws(
      () => addTerm(f.ctx, f.viewer, { name: 'X', startsOn: '2028-01-01', endsOn: '2028-02-01' }),
      /role cannot/,
    );
    f.close();
  });

  test('the first term added is open; classes need a name and a level', async () => {
    const f = await fixture({ invoice: false });
    f.ctx.db.exec('DELETE FROM fee_structures; DELETE FROM terms');
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM terms')?.n, 0);
    const id = addTerm(f.ctx, f.bursar, { name: 'First', startsOn: '2026-01-05', endsOn: '2026-04-03' });
    assert.equal(
      f.ctx.db.one<{ status: string }>('SELECT status FROM terms WHERE id = ?', id)?.status,
      'open',
    );
    assert.throws(
      () => addClass(f.ctx, f.bursar, { name: 'Form 1', level: 1 }),
      (e) => field(e) === 'name',
    );
    assert.throws(
      () => addClass(f.ctx, f.bursar, { name: 'Form 9', level: 0 }),
      (e) => field(e) === 'level',
    );
    assert.throws(
      () => addClass(f.ctx, f.bursar, { name: 'Form 9', level: 2.5 }),
      (e) => field(e) === 'level',
    );
    f.close();
  });

  test('fee heads: a code in letters, digits and underscores; a priority from 1 to 99; unique codes', async () => {
    const f = await fixture();
    assert.throws(
      () => addFeeHead(f.ctx, f.bursar, { code: 'bad code', name: 'X', priority: 1, appliesTo: 'all' }),
      (e) => field(e) === 'code',
    );
    assert.throws(
      () => addFeeHead(f.ctx, f.bursar, { code: 'OK', name: 'X', priority: 0, appliesTo: 'all' }),
      (e) => field(e) === 'priority',
    );
    assert.throws(
      () => addFeeHead(f.ctx, f.bursar, { code: 'OK', name: 'X', priority: 5, appliesTo: 'everyone' }),
      (e) => field(e) === 'appliesTo',
    );
    assert.throws(
      () => addFeeHead(f.ctx, f.bursar, { code: 'tuition', name: 'X', priority: 5, appliesTo: 'all' }),
      (e) => field(e) === 'code',
    );
    assert.throws(
      () => setHeadPriority(f.ctx, f.bursar, f.ids.tuition, 100),
      (e) => field(e) === 'priority',
    );
    const arrears = f.ctx.db.one<{ id: number }>(`SELECT id FROM fee_heads WHERE code = 'ARREARS'`) as {
      id: number;
    };
    assert.throws(() => setHeadPriority(f.ctx, f.bursar, arrears.id, 5), /cannot be changed/);
    assert.throws(
      () =>
        setFee(f.ctx, f.bursar, {
          termId: f.ids.term2,
          classId: f.ids.form1,
          feeHeadId: arrears.id,
          amount: 100,
        }),
      /cannot be priced/,
    );
    f.close();
  });

  test('fees: whole shillings, an existing term, class and head; setting again replaces the amount', async () => {
    const f = await fixture();
    for (const amount of [0, -5, 10.5, 'abc'])
      assert.throws(
        () =>
          setFee(f.ctx, f.bursar, {
            termId: f.ids.term2,
            classId: f.ids.form1,
            feeHeadId: f.ids.tuition,
            amount,
          }),
        (e) => field(e) === 'amount',
      );
    assert.throws(
      () =>
        setFee(f.ctx, f.bursar, { termId: 999, classId: f.ids.form1, feeHeadId: f.ids.tuition, amount: 5 }),
      /term does not exist/,
    );
    assert.throws(
      () =>
        setFee(f.ctx, f.bursar, { termId: f.ids.term2, classId: 999, feeHeadId: f.ids.tuition, amount: 5 }),
      /class does not exist/,
    );
    assert.throws(
      () => setFee(f.ctx, f.bursar, { termId: f.ids.term2, classId: f.ids.form1, feeHeadId: 999, amount: 5 }),
      /cannot be priced/,
    );
    setFee(f.ctx, f.bursar, {
      termId: f.ids.term2,
      classId: f.ids.form1,
      feeHeadId: f.ids.tuition,
      amount: 11_000,
    });
    assert.equal(
      f.ctx.db.one<{ amount: number }>(
        'SELECT amount FROM fee_structures WHERE term_id = ? AND class_id = ? AND fee_head_id = ?',
        f.ids.term2,
        f.ids.form1,
        f.ids.tuition,
      )?.amount,
      11_000,
    );
    f.close();
  });

  test('students and guardians: normalised admission numbers, unique, valid phones, at least one child', async () => {
    const f = await fixture();
    const id = addStudent(f.ctx, f.bursar, {
      admission: 'adm / 2005',
      firstName: ' Eve ',
      lastName: 'Zuri',
      classId: f.ids.form1,
      boarding: true,
      transport: 1,
    });
    assert.deepEqual(
      f.ctx.db.one('SELECT admission_no, first_name, boarding, transport FROM students WHERE id = ?', id),
      { admission_no: 'ADM2005', first_name: 'Eve', boarding: 1, transport: 1 },
    );
    assert.throws(
      () =>
        addStudent(f.ctx, f.bursar, {
          admission: 'ADM-2005',
          firstName: 'X',
          lastName: 'Y',
          classId: f.ids.form1,
        }),
      (e) => field(e) === 'admission',
    );
    assert.throws(
      () =>
        addStudent(f.ctx, f.bursar, { admission: '7', firstName: 'X', lastName: 'Y', classId: f.ids.form1 }),
      (e) => field(e) === 'admission',
    );
    assert.throws(
      () =>
        addStudent(f.ctx, f.bursar, {
          admission: '3001',
          firstName: '',
          lastName: 'Y',
          classId: f.ids.form1,
        }),
      (e) => field(e) === 'firstName',
    );
    assert.throws(
      () =>
        addStudent(f.ctx, f.bursar, {
          admission: '3001',
          firstName: 'X',
          lastName: 'x'.repeat(50),
          classId: f.ids.form1,
        }),
      (e) => field(e) === 'lastName',
    );
    assert.throws(
      () => addStudent(f.ctx, f.bursar, { admission: '3001', firstName: 'X', lastName: 'Y', classId: 999 }),
      /class does not exist/,
    );
    assert.throws(
      () => addGuardian(f.ctx, f.bursar, { name: 'G', phone: '12345', studentIds: [id] }),
      (e) => field(e) === 'phone',
    );
    assert.throws(
      () => addGuardian(f.ctx, f.bursar, { name: 'G', phone: 12345, studentIds: [id] }),
      (e) => field(e) === 'phone',
    );
    assert.throws(
      () => addGuardian(f.ctx, f.bursar, { name: 'G', phone: '0711111111', studentIds: [] }),
      (e) => field(e) === 'studentIds',
    );
    assert.throws(
      () => addGuardian(f.ctx, f.bursar, { name: 'G', phone: '0711111111', studentIds: [999] }),
      /does not exist/,
    );
    assert.throws(
      () => addGuardian(f.ctx, f.approver, { name: 'G', phone: '0711111111', studentIds: [id] }),
      /role cannot/,
    );
    f.close();
  });
});
