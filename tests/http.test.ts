import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createServer } from '../src/server/bootstrap.ts';
import { SECURITY_HEADERS, toAppError } from '../src/server/http/app.ts';
import { Client, fixture } from './helpers.ts';

describe('HTTP behaviour', () => {
  test('every response carries the security headers, a request id and no cache', async () => {
    const f = await fixture();
    const c = new Client(f);
    for (const r of [
      await c.get('/api/health'),
      await c.get('/api/dashboard'),
      await c.get('/api/nothing-here'),
    ]) {
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
      assert.match(r.headers.get('x-request-id') ?? '', /^[0-9a-f]{12}$/);
    }
    assert.match(SECURITY_HEADERS['Content-Security-Policy'] as string, /script-src 'self'(?!.*unsafe)/);
    assert.equal(SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
    f.close();
  });

  test('errors have one shape and say what to do; an unknown address is 404', async () => {
    const f = await fixture();
    const c = new Client(f);
    const r = await c.post('/api/auth/login', { username: 'bursar', pin: '000000' });
    assert.equal(r.status, 401);
    assert.deepEqual(Object.keys(r.json.error).sort(), ['code', 'message']);
    assert.equal((await c.get('/api/nothing-here')).status, 404);
    await c.signIn('bursar');
    const v = await c.post('/api/classes', { name: '', level: 1 });
    assert.equal(v.status, 422);
    assert.equal(v.json.error.code, 'validation');
    assert.equal(v.json.error.field, 'name');
    assert.match(v.json.error.message, /Enter a class name/);
    f.close();
  });

  test('refuses a body that is not JSON, not an object, or too large', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.signIn('bursar');
    const raw = (body: string, extra: Record<string, string> = {}) =>
      f.app.request('http://ada.test/api/classes', {
        method: 'POST',
        headers: {
          'x-ada-cookie': `ada_session=${(c as unknown as { jar: Map<string, string> }).jar.get('ada_session')}`,
          'x-requested-with': 'ada-fees',
          'x-csrf-token': c.csrf,
          'content-type': 'application/json',
          ...extra,
        },
        body,
      });
    assert.equal((await raw('{nope')).status, 422);
    assert.equal((await raw('[1,2]')).status, 422);
    assert.equal((await raw('"text"')).status, 422);
    assert.equal((await raw('x'.repeat(1_200_000))).status, 413);
    assert.equal((await raw('{}', { 'content-length': '5000000' })).status, 413);
    f.close();
  });

  test('an unexpected failure returns a plain message: no stack, no SQL, no internals', async () => {
    const f = await fixture();
    f.mock.config = async () => {
      throw new TypeError('secret internal detail at /srv/app/db.ts');
    };
    const c = new Client(f);
    assert.equal((await c.guardianSignIn('1001', '0700000001')).status, 200);
    const r = await c.post('/api/guardian/payments', {
      amount: 1000,
      phone: '0712000111',
      provider: 'gateway_mock',
      createKey: 'a-valid-key-1234',
    });
    assert.equal(r.status, 500);
    assert.equal(r.json.error.message, 'Something went wrong. Nothing was changed.');
    assert.ok(!JSON.stringify(r.json).includes('secret'));
    f.close();
  });

  test('database refusals are translated, never shown raw', () => {
    assert.equal(toAppError(new Error('term_closed: this term is closed')).code, 'term_closed');
    assert.equal(
      toAppError(new Error('payments is append-only: record a correction as a new row')).code,
      'forbidden',
    );
    assert.equal(toAppError(new Error('invariant: a balance would go below zero')).code, 'conflict');
    const unknown = toAppError(new Error('SQLITE_ERROR: no such table: students at /srv/app/db.ts:12'));
    assert.equal(unknown.code, 'invariant');
    assert.equal(unknown.message, 'Something went wrong. Nothing was changed.');
    assert.equal(toAppError('not even an error').message, 'Something went wrong. Nothing was changed.');
  });

  test('logs one line per request with no names, phone numbers or bodies', async () => {
    const lines: Record<string, unknown>[] = [];
    const f = await fixture();
    const { app } = createServer({
      db: f.ctx.db,
      clock: f.clock,
      cfg: { scryptN: 1024 },
      cookieMode: 'bridge',
      log: (l) => lines.push(l),
    });
    await app.request('http://ada.test/api/guardian/login', {
      method: 'POST',
      headers: { 'x-requested-with': 'ada-fees' },
      body: JSON.stringify({ admission: '1001', phone: '0700000001' }),
    });
    assert.equal(lines.length, 1);
    assert.deepEqual(Object.keys(lines[0] as object).sort(), ['method', 'ms', 'path', 'rid', 'status']);
    assert.ok(!JSON.stringify(lines).includes('0700000001'));
    f.close();
  });

  test('csv export neutralises a cell that a spreadsheet would run as a formula', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.signIn('bursar');
    await c.post('/api/students', {
      admission: '8888',
      firstName: '=HYPERLINK("http://x")',
      lastName: 'Zuri',
      classId: f.ids.form1,
    });
    await c.post(`/api/terms/${f.ids.term1}/invoice`);
    const r = await f.app.request(`http://ada.test/api/reports/class/${f.ids.form1}/csv`, {
      headers: {
        'x-ada-cookie': `ada_session=${(c as unknown as { jar: Map<string, string> }).jar.get('ada_session')}`,
      },
    });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /text\/csv/);
    const text = await r.text();
    assert.match(text, /"'=HYPERLINK\(""http:\/\/x""\)"/);
    f.close();
  });
});
