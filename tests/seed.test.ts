import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from '../src/server/bootstrap.ts';
import { ensureSchema } from '../src/server/db/init.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { verifyAuditChain } from '../src/server/audit.ts';
import { seedDemo } from '../src/server/seed.ts';
import { ManualClock } from '../src/shared/time.ts';
import { openDb, T0, TEST_CFG } from './helpers.ts';

test('the demo seed builds a coherent school through the real services', async () => {
  const clock = new ManualClock(T0);
  const db = openDb();
  const { ctx } = createServer({ db, clock, cfg: TEST_CFG });
  await seedDemo(ctx, clock);
  assert.equal(clock.now(), T0, 'the clock is back at today after the seed');
  assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM students')?.n, 48);
  assert.equal(
    db.one<{ status: string }>(`SELECT status FROM terms WHERE name = 'Term 1'`)?.status,
    'closed',
  );
  assert.equal(db.one<{ status: string }>(`SELECT status FROM terms WHERE name = 'Term 2'`)?.status, 'open');
  assert.equal(
    db.one<{ status: string }>(`SELECT status FROM terms WHERE name = 'Term 3'`)?.status,
    'upcoming',
  );
  const report = verifyLedger(ctx);
  assert.ok(ledgerIsSound(report), JSON.stringify(report));
  assert.equal(verifyAuditChain(ctx), null);
  assert.ok(
    (db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM carry_forwards`)?.n ?? 0) > 0,
    'Term 1 arrears were carried forward',
  );
  assert.equal(ensureSchema(db), false, 'seeding again does nothing');
});
