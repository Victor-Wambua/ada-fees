import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createServer } from '../src/server/bootstrap.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { seedDemo } from '../src/server/seed.ts';
import {
  dismissException,
  importStatement,
  importRows,
  listExceptions,
  listImports,
  parkException,
  resolveUnmatched,
} from '../src/server/services/imports.ts';
import { owedNow } from '../src/server/queries.ts';
import { sampleStatement } from '../src/shared/sampleStatement.ts';
import { ManualClock } from '../src/shared/time.ts';
import { fixture, openDb, T0, TEST_CFG } from './helpers.ts';

const HEAD = 'Receipt No.,Completion Time,Transaction Status,Paid In,A/C No.';
const csv = (...rows: string[]) => [HEAD, ...rows].join('\n') + '\n';

describe('importing a paybill statement', () => {
  test('applies exact admission numbers on its own, ignoring case, spaces and separators', async () => {
    const f = await fixture();
    const s = importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: csv(
        'AAA0000001,2026-11-28 09:00,Completed,"3,000",1002',
        'AAA0000002,2026-11-28 09:05,Completed,2000, 1 0 0 2 ',
        'AAA0000003,2026-11-28 09:06,Completed,1000,1002',
      ),
    });
    assert.deepEqual([s.applied, s.exception, s.duplicate], [3, 0, 0]);
    assert.equal(owedNow(f.ctx, f.ids.s2), 4000);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('never applies a near miss: it is held as unidentified with suggestions for a person to choose', async () => {
    const f = await fixture();
    const s = importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: csv(
        'BBB0000001,2026-11-28 09:00,Completed,5000,1020',
        'BBB0000002,2026-11-28 09:00,Completed,800,adm/1002',
      ),
    });
    assert.equal(s.exception, 2);
    assert.equal(s.applied, 0);
    assert.equal(
      f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM allocations')?.n,
      0,
      'nothing was allocated on a guess',
    );
    const ex = listExceptions(f.ctx, f.bursar);
    assert.equal(ex.length, 2);
    const prefix = ex.find((e) => e.accountRaw === 'adm/1002');
    assert.equal(prefix?.suggestions[0]?.admission, '1002');
    assert.equal(prefix?.suggestions[0]?.reason, 'prefix_or_separator');
    const report = verifyLedger(f.ctx);
    assert.equal(
      report.accounts.find((a) => a.code === '2100')?.balance,
      5800,
      'the money is counted, held as unidentified',
    );
    assert.ok(ledgerIsSound(report));
    f.close();
  });

  test('a person resolves it once: allocation, receipt and journal follow, and a second person is told it is done', async () => {
    const f = await fixture();
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: csv('CCC0000001,2026-11-28 09:00,Completed,4000,10O2'),
    });
    const [ex] = listExceptions(f.ctx, f.bursar);
    assert.equal(ex?.suggestions[0]?.reason, 'letter_for_digit');
    const done = resolveUnmatched(
      f.ctx,
      f.bursar,
      (ex as { id: number }).id,
      f.ids.s2,
      'Checked with the parent',
    );
    assert.equal(done.receiptNumber, 1);
    assert.equal(owedNow(f.ctx, f.ids.s2), 6000);
    assert.throws(
      () => resolveUnmatched(f.ctx, f.bursar, (ex as { id: number }).id, f.ids.s3),
      /already dealt with/,
    );
    const report = verifyLedger(f.ctx);
    assert.equal(report.accounts.find((a) => a.code === '2100')?.balance, 0);
    assert.ok(ledgerIsSound(report));
    f.close();
  });

  test('importing the same file again changes nothing', async () => {
    const f = await fixture();
    const text = csv(
      'DDD0000001,2026-11-28 09:00,Completed,3000,1002',
      'DDD0000002,2026-11-28 09:00,Completed,3000,9999',
      'DDD0000003,2026-11-28 09:00,Completed,1500.50,1002',
    );
    importStatement(f.ctx, f.bursar, { filename: 'a.csv', text });
    const again = importStatement(f.ctx, f.bursar, { filename: 'a.csv', text });
    assert.deepEqual([again.applied, again.duplicate, again.exception, again.invalid], [0, 2, 0, 1]);
    assert.equal(f.ctx.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM payments')?.n, 2);
    assert.equal(
      listExceptions(f.ctx, f.bursar).filter((e) => e.kind === 'invalid_row').length,
      1,
      'the bad row is raised once',
    );
    assert.equal(listImports(f.ctx, f.bursar).length, 2);
    assert.equal(importRows(f.ctx, f.bursar, 1).length, 3);
    f.close();
  });

  test('the same receipt twice in one file counts once; failed rows and money out are skipped; cents need a person', async () => {
    const f = await fixture();
    const text = [
      HEAD,
      'EEE0000001,2026-11-28 09:00,Completed,1000,1002',
      'EEE0000001,2026-11-28 09:00,Completed,1000,1002',
      'EEE0000002,2026-11-28 09:00,Failed,1000,1002',
      'EEE0000003,2026-11-28 09:00,Completed,2500.75,1002',
    ].join('\n');
    const s = importStatement(f.ctx, f.bursar, { filename: 'a.csv', text });
    assert.deepEqual([s.applied, s.duplicate, s.skipped, s.invalid], [1, 1, 1, 1]);
    const bad = listExceptions(f.ctx, f.bursar).find((e) => e.kind === 'invalid_row');
    assert.match(bad?.detail ?? '', /cents/);
    dismissException(f.ctx, f.bursar, (bad as { id: number }).id, 'Cents: asked the bank to confirm');
    f.close();
  });

  test('parking leaves the money unidentified on purpose; dismissing is for items that hold no money', async () => {
    const f = await fixture();
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: csv('FFF0000001,2026-11-28 09:00,Completed,900,'),
    });
    const [ex] = listExceptions(f.ctx, f.bursar);
    assert.throws(
      () => dismissException(f.ctx, f.bursar, (ex as { id: number }).id, 'trying to hide it'),
      /already counted/,
    );
    assert.throws(() => parkException(f.ctx, f.bursar, (ex as { id: number }).id, 'no'), /what you checked/);
    parkException(f.ctx, f.bursar, (ex as { id: number }).id, 'Payer to be traced with the bank');
    assert.equal(listExceptions(f.ctx, f.bursar).length, 0);
    assert.equal(listExceptions(f.ctx, f.bursar, 'all')[0]?.status, 'parked');
    assert.equal(verifyLedger(f.ctx).accounts.find((a) => a.code === '2100')?.balance, 900);
    f.close();
  });

  test('refuses bad files with a message that names the problem', async () => {
    const f = await fixture();
    assert.throws(
      () => importStatement(f.ctx, f.bursar, { filename: 'a.csv', text: 'Foo,Bar\n1,2' }),
      /must name these columns/,
    );
    assert.throws(() => importStatement(f.ctx, f.bursar, { filename: 'a.csv', text: '' }), /empty/);
    assert.throws(
      () => importStatement(f.ctx, f.bursar, { filename: 'a.csv', text: 'x'.repeat(1_000_001) }),
      /larger than/,
    );
    for (const who of [f.viewer, f.approver])
      assert.throws(() => importStatement(f.ctx, who, { filename: 'a.csv', text: csv() }), /role cannot/);
    f.close();
  });

  test('a prompt payment that also appears on the statement is recognised as the same money', async () => {
    const f = await fixture();
    importStatement(f.ctx, f.bursar, {
      filename: 'a.csv',
      text: csv('GGG0000001,2026-11-28 09:00,Completed,1000,1002'),
    });
    const again = importStatement(f.ctx, f.bursar, {
      filename: 'b.csv',
      text: csv('GGG0000001,2026-11-28 09:00,Completed,1000,AF7K3M9QXZ'),
    });
    assert.equal(again.duplicate, 1);
    f.close();
  });
});

describe('the sample statement shipped with the demo', () => {
  test('shows every outcome and leaves the books sound', async () => {
    const clock = new ManualClock(T0);
    const db = openDb();
    const { ctx } = createServer({ db, clock, cfg: TEST_CFG });
    await seedDemo(ctx, clock);
    const bursar = { kind: 'staff', id: 1, name: 'Grace W. (bursar)', role: 'bursar' } as const;
    const before = db.one<{ n: number }>('SELECT COUNT(*) AS n FROM receipts')?.n ?? 0;
    const s = importStatement(ctx, bursar, { filename: 'sample.csv', text: sampleStatement(T0) });
    assert.deepEqual(
      {
        applied: s.applied,
        duplicate: s.duplicate,
        exception: s.exception,
        skipped: s.skipped,
        invalid: s.invalid,
      },
      { applied: 3, duplicate: 2, exception: 4, skipped: 2, invalid: 1 },
    );
    assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM receipts')?.n, before + 3);
    const ex = listExceptions(ctx, bursar);
    assert.equal(ex.length, 5);
    const wrong = ex.find((e) => e.accountRaw === 'adm/1058');
    assert.equal(wrong?.suggestions[0]?.admission, '1058');
    assert.equal(ex.find((e) => e.accountRaw === '1O45')?.suggestions[0]?.admission, '1045');
    assert.ok(ex.find((e) => e.accountRaw === '1330')?.suggestions.some((x) => x.admission === '1030'));
    assert.equal(ex.find((e) => e.detail.includes('No account number'))?.suggestions.length, 0);
    assert.ok(ledgerIsSound(verifyLedger(ctx)));
    // Importing it again changes nothing.
    const again = importStatement(ctx, bursar, { filename: 'sample.csv', text: sampleStatement(T0) });
    assert.equal(again.applied + again.exception, 0);
    assert.equal(listExceptions(ctx, bursar).length, 5);
  });
});
