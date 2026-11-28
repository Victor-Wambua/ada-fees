import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { guardianLogin, phoneHash } from '../src/server/services/auth.ts';
import { eraseGuardian, markStudentLeft } from '../src/server/services/privacy.ts';
import { Client, fixture } from './helpers.ts';

const GENERIC = /could not match that admission number and phone number/;

describe('a guardian opens a balance with an admission number and their phone', () => {
  test('works with any usual phone layout and any spelling of the admission number', async () => {
    const f = await fixture();
    for (const [admission, phone] of [
      ['1001', '0700 000 001'],
      [' 1003 ', '+254700000001'],
      ['1001', '254700000001'],
    ] as const) {
      assert.equal(guardianLogin(f.ctx, { admission, phone }).actor.kind, 'guardian');
    }
    f.close();
  });

  test('a wrong admission number, a wrong phone and an unknown pair all get the same answer', async () => {
    const f = await fixture();
    const msgs = [
      () => guardianLogin(f.ctx, { admission: '9999', phone: '0700000001' }),
      () => guardianLogin(f.ctx, { admission: '1001', phone: '0700000009' }),
      () => guardianLogin(f.ctx, { admission: '1002', phone: '0700000001' }), // a real guardian, someone else's child
      () => guardianLogin(f.ctx, { admission: '', phone: '' }),
      () => guardianLogin(f.ctx, { admission: '1001', phone: 'abc' }),
    ].map((fn) => {
      try {
        fn();
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    });
    for (const m of msgs) assert.match(m, GENERIC);
    assert.equal(new Set(msgs).size, 1);
    f.close();
  });

  test('five failures for one admission number lock it for 15 minutes, even for the right phone', async () => {
    const f = await fixture();
    for (let i = 0; i < 5; i++)
      assert.throws(() => guardianLogin(f.ctx, { admission: '1001', phone: '0700000009' }), GENERIC);
    assert.throws(
      () => guardianLogin(f.ctx, { admission: '1001', phone: '0700000001' }),
      (e: { code: string }) => e.code === 'rate_limited',
    );
    f.clock.advance(15 * 60_000 + 1000);
    assert.equal(guardianLogin(f.ctx, { admission: '1001', phone: '0700000001' }).actor.kind, 'guardian');
    f.close();
  });

  test('walking through many admission numbers is stopped by the per-client limit', async () => {
    const f = await fixture();
    for (let i = 0; i < 20; i++)
      assert.throws(
        () => guardianLogin(f.ctx, { admission: String(2000 + i), phone: '0700000001', client: '10.0.0.9' }),
        GENERIC,
      );
    assert.throws(
      () => guardianLogin(f.ctx, { admission: '1001', phone: '0700000001', client: '10.0.0.9' }),
      (e: { code: string }) => e.code === 'rate_limited',
    );
    assert.equal(
      guardianLogin(f.ctx, { admission: '1001', phone: '0700000001', client: '10.0.0.10' }).actor.kind,
      'guardian',
      'another client is not affected',
    );
    f.close();
  });

  test('a guardian reads only their own children; staff pages and other families are closed to them', async () => {
    const f = await fixture();
    const c = new Client(f);
    assert.equal((await c.guardianSignIn('1002', '0700000002')).status, 200);
    const overview = await c.get('/api/guardian/overview');
    assert.deepEqual(
      overview.json.data.children.map((x: { student: { admission: string } }) => x.student.admission),
      ['1002'],
    );
    assert.equal((await c.get('/api/dashboard')).status, 401);
    assert.equal((await c.get(`/api/students/${f.ids.s1}`)).status, 401);
    assert.equal((await c.get('/api/guardian/receipts/1')).status, 404);
    assert.equal((await c.get('/api/guardian/payments/AFNOTMINE1')).status, 404);
    f.close();
  });

  test('a guardian erased, or a child who has left, can no longer sign in', async () => {
    const f = await fixture();
    markStudentLeft(f.ctx, f.bursar, f.ids.s2);
    assert.throws(() => guardianLogin(f.ctx, { admission: '1002', phone: '0700000002' }), GENERIC);
    eraseGuardian(f.ctx, f.approver, f.ids.g1);
    assert.throws(() => guardianLogin(f.ctx, { admission: '1001', phone: '0700000001' }), GENERIC);
    f.close();
  });

  test('the phone is kept as a keyed hash, and the key is per database', async () => {
    const f = await fixture();
    const g = f.ctx.db.one<{ phone_hash: string; phone_masked: string }>(
      'SELECT phone_hash, phone_masked FROM guardians WHERE id = ?',
      f.ids.g1,
    );
    assert.equal(g?.phone_masked, '2547****001');
    assert.equal(g?.phone_hash, phoneHash(f.ctx, '254700000001'));
    const other = await fixture();
    assert.notEqual(phoneHash(other.ctx, '254700000001'), g?.phone_hash);
    f.close();
    other.close();
  });
});
