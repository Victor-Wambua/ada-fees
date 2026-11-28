import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createServer } from '../src/server/bootstrap.ts';
import { DEFAULT_CONFIG } from '../src/server/context.ts';
import { SCRYPT_N, sha256Hex } from '../src/server/crypto.ts';
import { createUser, login, logout, resolveSession } from '../src/server/services/auth.ts';
import { Client, fixture } from './helpers.ts';

describe('staff sign-in', () => {
  test('PINs are stored only as salted scrypt hashes, at the documented cost', async () => {
    assert.equal(SCRYPT_N, 16_384);
    assert.equal(DEFAULT_CONFIG.scryptN, 16_384);
    const f = await fixture();
    const rows = f.ctx.db.all<{ pin_hash: string; pin_salt: string }>('SELECT pin_hash, pin_salt FROM users');
    assert.equal(
      new Set(rows.map((r) => r.pin_hash)).size,
      3,
      'three users with the same PIN have three different hashes',
    );
    for (const r of rows) {
      assert.match(r.pin_hash, /^[0-9a-f]{64}$/);
      assert.match(r.pin_salt, /^[0-9a-f]{32}$/);
      assert.ok(!r.pin_hash.includes('123456'));
    }
    f.close();
  });

  test('a wrong PIN and an unknown user get the same answer', async () => {
    const f = await fixture();
    const a = await login(f.ctx, 'bursar', '000000').catch((e) => e);
    const b = await login(f.ctx, 'nobody', '000000').catch((e) => e);
    assert.equal(a.code, 'unauthenticated');
    assert.equal(a.message, b.message);
    assert.equal(a.code, b.code);
    f.close();
  });

  test('five wrong PINs lock the account, the lock grows, and the right PIN does not help while it lasts', async () => {
    const f = await fixture();
    for (let i = 0; i < 5; i++) await assert.rejects(login(f.ctx, 'bursar', '999999'), /do not match/);
    await assert.rejects(
      login(f.ctx, 'bursar', '123456'),
      (e: { code: string; retryAfterSec: number }) => e.code === 'locked' && e.retryAfterSec === 60,
    );
    f.clock.advance(61_000);
    assert.equal((await login(f.ctx, 'bursar', '123456')).actor.kind, 'staff');
    // A success clears the ladder; wrong PINs again start from one minute.
    for (let i = 0; i < 5; i++) await assert.rejects(login(f.ctx, 'bursar', '999999'));
    await assert.rejects(
      login(f.ctx, 'bursar', '123456'),
      (e: { retryAfterSec: number }) => e.retryAfterSec === 60,
    );
    // Without a success in between, the next lock is twice as long.
    f.clock.advance(61_000);
    for (let i = 0; i < 5; i++) await assert.rejects(login(f.ctx, 'bursar', '999999'));
    await assert.rejects(
      login(f.ctx, 'bursar', '123456'),
      (e: { retryAfterSec: number }) => e.retryAfterSec === 120,
    );
    f.close();
  });

  test('refuses a weak or malformed credential when a user is made', async () => {
    const f = await fixture();
    for (const pin of ['12345', '1234567', 'abcdef', '12 456'])
      await assert.rejects(
        createUser(f.ctx, { username: 'newuser', displayName: 'N', role: 'viewer', pin }),
        /six digits/,
      );
    for (const username of ['AB', 'has space', '1leading', 'x'.repeat(30)])
      await assert.rejects(
        createUser(f.ctx, { username, displayName: 'N', role: 'viewer', pin: '123456' }),
        /username/,
      );
    f.close();
  });
});

describe('sessions', () => {
  test('the token is stored only as a hash', async () => {
    const f = await fixture();
    const s = await login(f.ctx, 'bursar', '123456');
    const stored = f.ctx.db.all<{ token_hash: string; csrf: string }>(
      'SELECT token_hash, csrf FROM sessions',
    );
    assert.equal(stored.length, 1);
    assert.equal(stored[0]?.token_hash, sha256Hex(s.token));
    assert.notEqual(stored[0]?.token_hash, s.token);
    f.close();
  });

  test('idle for 30 minutes ends the session; use slides the window; 12 hours is the hard limit', async () => {
    const f = await fixture();
    const s = await login(f.ctx, 'bursar', '123456');
    f.clock.advance(29 * 60_000);
    assert.ok(resolveSession(f.ctx, s.token, 'staff'));
    f.clock.advance(29 * 60_000);
    assert.ok(resolveSession(f.ctx, s.token, 'staff'), 'still open because it was used 29 minutes ago');
    f.clock.advance(31 * 60_000);
    assert.equal(resolveSession(f.ctx, s.token, 'staff'), null);
    const t = await login(f.ctx, 'bursar', '123456');
    for (let i = 0; i < 24; i++) {
      f.clock.advance(29 * 60_000);
      assert.ok(resolveSession(f.ctx, t.token, 'staff'), `minute ${(i + 1) * 29}`);
    }
    f.clock.advance(29 * 60_000);
    assert.equal(resolveSession(f.ctx, t.token, 'staff'), null, 'past 12 hours it ends even if used');
    f.close();
  });

  test('sign-out ends the session; a token of the wrong kind or an unknown token gets nothing', async () => {
    const f = await fixture();
    const s = await login(f.ctx, 'bursar', '123456');
    assert.equal(resolveSession(f.ctx, s.token, 'guardian'), null);
    assert.equal(resolveSession(f.ctx, undefined, 'staff'), null);
    assert.equal(resolveSession(f.ctx, 'made-up', 'staff'), null);
    logout(f.ctx, s.token);
    logout(f.ctx, undefined);
    assert.equal(resolveSession(f.ctx, s.token, 'staff'), null);
    f.close();
  });

  test('a deactivated user loses the session at once', async () => {
    const f = await fixture();
    const s = await login(f.ctx, 'viewer', '123456');
    f.ctx.db.run(`UPDATE users SET active = 0 WHERE username = 'viewer'`);
    assert.equal(resolveSession(f.ctx, s.token, 'staff'), null);
    f.close();
  });
});

describe('over HTTP', () => {
  test('every state change needs the app header and the session CSRF token', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.signIn('bursar');
    const body = { name: 'Term 9', startsOn: '2028-01-01', endsOn: '2028-03-01' };
    const noHeader = await f.app.request('http://ada.test/api/terms', {
      method: 'POST',
      headers: {
        'x-ada-cookie': 'ada_session=x',
        'content-type': 'application/json',
        'x-csrf-token': c.csrf,
      },
      body: JSON.stringify(body),
    });
    assert.equal(noHeader.status, 403);
    const noToken = await c.request('POST', '/api/terms', body, { 'x-csrf-token': '' });
    assert.equal(noToken.status, 403);
    const wrongToken = await c.request('POST', '/api/terms', body, { 'x-csrf-token': 'nope' });
    assert.equal(wrongToken.status, 403);
    const ok = await c.post('/api/terms', body);
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    f.close();
  });

  test('a session expires after 30 idle minutes, and sign-out is real', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.signIn('viewer');
    assert.equal((await c.get('/api/dashboard')).status, 200);
    f.clock.advance(31 * 60_000);
    const expired = await c.get('/api/dashboard');
    assert.equal(expired.status, 401);
    await c.signIn('viewer');
    await c.post('/api/auth/logout');
    assert.equal((await c.get('/api/dashboard')).status, 401);
    f.close();
  });

  test('the real cookie mode sets HttpOnly, Secure and SameSite=Strict, and reads the session back from the Cookie header', async () => {
    const f = await fixture();
    const { app } = createServer({
      db: f.ctx.db,
      clock: f.clock,
      cfg: { scryptN: 1024 },
      cookieMode: 'http',
    });
    const res = await app.request('http://ada.test/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'ada-fees' },
      body: JSON.stringify({ username: 'viewer', pin: '123456' }),
    });
    assert.equal(res.status, 200);
    const cookie = res.headers.get('set-cookie') ?? '';
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=43200'])
      assert.ok(cookie.includes(flag), `${flag} in ${cookie}`);
    const next = await app.request('http://ada.test/api/auth/session', {
      headers: { cookie: cookie.split(';')[0] as string },
    });
    assert.equal(next.status, 200);
    assert.equal((await app.request('http://ada.test/api/auth/session')).status, 401);
    f.close();
  });
});
