import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AppError } from '../src/shared/errors.ts';
import { ledgerIsSound, verifyLedger } from '../src/server/journal.ts';
import { owedNow } from '../src/server/queries.ts';
import {
  getRequest,
  guardianOverview,
  recentRequests,
  refreshRequest,
  startPayment,
  type StartInput,
} from '../src/server/services/guardian.ts';
import { importStatement, listExceptions } from '../src/server/services/imports.ts';
import { closeTerm } from '../src/server/services/terms.ts';
import { receiptView, studentLedger } from '../src/server/services/reports.ts';
import { fixture, guardianActor, type Fixture } from './helpers.ts';

let n = 0;
const key = () => `create-key-${++n}-abcdef`;
const base = (over: Partial<StartInput> = {}): StartInput => ({
  amount: 5000,
  phone: '0712 000 111',
  provider: 'gateway_mock',
  createKey: key(),
  ...over,
});
const guardian = (f: Fixture, id = f.ids.g1) => guardianActor(f, id);
const count = (f: Fixture, table: string) =>
  f.ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n;
const poll = async (f: Fixture, id: string, ms = 2000) => {
  f.clock.advance(ms);
  return refreshRequest(f.ctx, guardian(f), id);
};
const succeed = (f: Fixture, over: Record<string, unknown> = {}) =>
  f.mock.settle(f.mock.last().id, {
    status: 'succeeded',
    mpesa_receipt: 'MOCKABC123',
    result_desc: 'ok',
    ...over,
  });

describe('paying by prompt through the gateway', () => {
  test('sends one prompt with an opaque reference and the key kept on file; nothing is paid until the gateway says succeeded', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    assert.equal(r.state, 'awaiting');
    assert.equal(f.mock.created.length, 1);
    const sent = f.mock.created[0]!;
    assert.match(sent.input.reference, /^AF[0-9A-HJKMNP-TV-Z]{8}$/);
    assert.equal(sent.input.reference, r.id);
    assert.equal(sent.input.amount, 5000);
    assert.equal(sent.input.phone, '254712000111', 'the phone is normalised');
    assert.equal(sent.input.description, 'School fees');
    for (const word of ['Ann', 'Cy', 'Zuri', '1001'])
      assert.ok(!JSON.stringify(sent.input).includes(word), `the gateway must not be told "${word}"`);
    assert.equal(
      f.ctx.db.one<{ gateway_key: string }>('SELECT gateway_key FROM payment_requests')?.gateway_key,
      sent.key,
      'the key on file is the key that was sent',
    );

    const waiting = await poll(f, r.id);
    assert.equal(waiting.state, 'awaiting');
    assert.equal(count(f, 'payments'), 0, 'confirming is not paid');
    assert.equal(count(f, 'receipts'), 0);

    succeed(f);
    const done = await poll(f, r.id);
    assert.equal(done.state, 'recorded');
    assert.equal(done.receiptNumber, 1);
    assert.equal(owedNow(f.ctx, f.ids.s1), 10_000, 'the default split paid the oldest arrears first');
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    const view = receiptView(f.ctx, 1, { guardianId: f.ids.g1 });
    assert.equal(view.payment.mpesaReceipt, 'MOCKABC123');
    assert.equal(view.payment.payerMasked, '2547****111');
    assert.equal((await poll(f, r.id)).state, 'recorded');
    assert.equal(count(f, 'payments'), 1);
    f.close();
  });

  test('a double submit with the same key is one request and one prompt', async () => {
    const f = await fixture();
    const input = base();
    const [a, b] = await Promise.all([
      startPayment(f.ctx, guardian(f), input),
      startPayment(f.ctx, guardian(f), input),
    ]);
    assert.equal(a.id, b.id);
    assert.equal(f.mock.created.length, 1);
    assert.equal(count(f, 'payment_requests'), 1);
    await assert.rejects(startPayment(f.ctx, guardian(f, f.ids.g2), input), /already in use/);
    f.close();
  });

  test('the request is on file before the gateway is called: a dropped connection is retried with the same key', async () => {
    const f = await fixture();
    f.mock.failCreate = true;
    const r = await startPayment(f.ctx, guardian(f), base());
    assert.equal(r.state, 'sending');
    assert.equal(r.needsRetry, true);
    assert.equal(f.mock.created.length, 0);
    const stored = f.ctx.db.one<{ gateway_key: string }>('SELECT gateway_key FROM payment_requests')
      ?.gateway_key as string;
    assert.ok(stored.length >= 8);
    assert.equal(
      (await refreshRequest(f.ctx, guardian(f), r.id)).needsRetry,
      true,
      'without a phone it cannot re-send',
    );
    f.mock.failCreate = false;
    const again = await refreshRequest(f.ctx, guardian(f), r.id, '0712000111');
    assert.equal(again.state, 'awaiting');
    assert.equal(f.mock.created[0]?.key, stored, 'the retry used the same key');
    f.close();
  });

  test('when the answer is lost after the gateway made the payment, a retry gets the same payment, not a second prompt', async () => {
    const f = await fixture();
    f.mock.dropResponse = true;
    const r = await startPayment(f.ctx, guardian(f), base());
    assert.equal(r.needsRetry, true);
    f.mock.dropResponse = false;
    const again = await refreshRequest(f.ctx, guardian(f), r.id, '0712000111');
    assert.equal(again.state, 'awaiting');
    assert.equal(f.mock.created.length, 1, 'the gateway saw one payment');
    assert.equal(f.mock.payments.size, 1);
    f.close();
  });

  test('gives up on a request that never reached the gateway, and says nothing was charged', async () => {
    const f = await fixture();
    f.mock.failCreate = true;
    const r = await startPayment(f.ctx, guardian(f), base());
    f.clock.advance(f.ctx.cfg.requestWindowMs + 1000);
    const out = await refreshRequest(f.ctx, guardian(f), r.id, '0712000111');
    assert.equal(out.state, 'timed_out');
    assert.match(out.resultText ?? '', /Nothing was charged/);
    f.close();
  });

  test('refuses before anything is made when the gateway is unreachable, or the amount is over its cap', async () => {
    const f = await fixture();
    f.mock.down = true;
    await assert.rejects(
      startPayment(f.ctx, guardian(f), base()),
      (e: AppError) => e.code === 'gateway_unreachable' && /Nothing was sent/.test(e.message),
    );
    f.mock.down = false;
    f.mock.cap = 1000;
    await assert.rejects(
      startPayment(f.ctx, guardian(f), base({ amount: 3500 })),
      (e: AppError) => e.code === 'validation' && e.field === 'amount' && /up to KES 1,000/.test(e.message),
    );
    assert.equal(count(f, 'payment_requests'), 0);
    assert.equal(f.mock.created.length, 0);
    f.close();
  });

  test('validates every input and keeps a guardian to their own children', async () => {
    const f = await fixture();
    const g = guardian(f);
    await assert.rejects(
      startPayment(f.ctx, g, base({ phone: '12345' })),
      (e: AppError) => e.field === 'phone',
    );
    await assert.rejects(startPayment(f.ctx, g, base({ amount: 0 })), (e: AppError) => e.field === 'amount');
    await assert.rejects(
      startPayment(f.ctx, g, base({ amount: 10.5 })),
      (e: AppError) => e.field === 'amount',
    );
    await assert.rejects(
      startPayment(f.ctx, g, base({ provider: 'cash' })),
      (e: AppError) => e.field === 'provider',
    );
    await assert.rejects(startPayment(f.ctx, g, base({ createKey: 'x' })), /safety key/);
    await assert.rejects(
      startPayment(f.ctx, g, base({ split: [{ studentId: f.ids.s2, amount: 5000 }] })),
      /own children/,
    );
    await assert.rejects(
      startPayment(f.ctx, g, base({ split: [{ studentId: f.ids.s1, amount: 1000 }] })),
      /add up to KES 1,000, not KES 5,000/,
    );
    await assert.rejects(
      startPayment(f.ctx, { kind: 'system', name: 'system' }, base()),
      /Open your balance/,
    );
    assert.equal(count(f, 'payment_requests'), 0);
    f.close();
  });

  test('a split chosen by the guardian is what gets allocated, on one receipt', async () => {
    const f = await fixture();
    const r = await startPayment(
      f.ctx,
      guardian(f),
      base({
        amount: 5000,
        split: [
          { studentId: f.ids.s1, amount: 3000 },
          { studentId: f.ids.s3, amount: 2000 },
        ],
      }),
    );
    succeed(f);
    const done = await poll(f, r.id);
    assert.equal(done.state, 'recorded');
    assert.equal(owedNow(f.ctx, f.ids.s1), 15_000 - 3000);
    assert.equal(owedNow(f.ctx, f.ids.s3), 12_000 - 2000);
    assert.equal(receiptView(f.ctx, 1, 'staff').children.length, 2);
    const overview = guardianOverview(f.ctx, guardian(f));
    assert.deepEqual(
      overview.children.map((c) => c.student.admission),
      ['1001', '1003'],
    );
    f.close();
  });

  for (const [status, state] of [
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
    ['timed_out', 'timed_out'],
  ] as const) {
    test(`${status}: nothing is recorded, and a retry is a new request with a new key`, async () => {
      const f = await fixture();
      const r = await startPayment(f.ctx, guardian(f), base());
      f.mock.settle(f.mock.last().id, { status, result_desc: 'Request cancelled by the user.' });
      const out = await poll(f, r.id);
      assert.equal(out.state, state);
      assert.equal(count(f, 'payments'), 0);
      assert.equal(owedNow(f.ctx, f.ids.s1), 15_000);
      const retry = await startPayment(f.ctx, guardian(f), base());
      assert.notEqual(retry.id, r.id);
      assert.notEqual(f.mock.created[1]?.key, f.mock.created[0]?.key);
      f.close();
    });
  }

  test('needs_review goes to a person, is never applied, and is raised once', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    f.mock.settle(f.mock.last().id, {
      status: 'needs_review',
      mpesa_receipt: 'REVIEW0001',
      flags: ['late_success'],
    });
    const out = await poll(f, r.id);
    assert.equal(out.state, 'needs_review');
    assert.equal(out.inReview, true);
    const polled = f.mock.polls;
    await poll(f, r.id);
    assert.equal(f.mock.polls, polled, 'a request in review is not polled again');
    assert.equal(count(f, 'payments'), 0);
    const ex = listExceptions(f.ctx, f.bursar);
    assert.equal(ex.length, 1);
    assert.equal(ex[0]?.kind, 'gateway_review');
    assert.match(ex[0]?.detail ?? '', /REVIEW0001/);
    assert.match(ex[0]?.detail ?? '', /statement/);
    f.close();
  });

  test('a success that does not match the request is not money: amount, reference, currency and a receipt must all agree', async () => {
    for (const [patch, text] of [
      [{ amount: 4999 }, /amount 4999/],
      [{ reference: 'AFSOMEONE1' }, /reference/],
      [{ currency: 'USD' }, /currency/],
      [{ mpesa_receipt: undefined }, /no M-Pesa receipt/],
    ] as const) {
      const f = await fixture();
      const r = await startPayment(f.ctx, guardian(f), base());
      succeed(f, patch);
      const out = await poll(f, r.id);
      assert.equal(out.state, 'mismatch');
      assert.equal(count(f, 'payments'), 0);
      assert.match(listExceptions(f.ctx, f.bursar)[0]?.detail ?? '', text);
      f.close();
    }
  });

  test('polls no faster than the minimum gap and honours Retry-After', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    f.clock.advance(2000);
    await Promise.all([refreshRequest(f.ctx, guardian(f), r.id), refreshRequest(f.ctx, guardian(f), r.id)]);
    assert.equal(f.mock.polls, 1);
    f.mock.rateLimit = 30;
    await poll(f, r.id, 2000);
    const afterLimit = f.mock.polls;
    await poll(f, r.id, 10_000);
    assert.equal(f.mock.polls, afterLimit, 'inside the Retry-After window no request is made');
    f.mock.rateLimit = null;
    await poll(f, r.id, 25_000);
    assert.equal(f.mock.polls, afterLimit + 1);
    f.close();
  });

  test('a lost connection while polling changes nothing, and a request nobody hears about eventually times out', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    f.mock.down = true;
    assert.equal((await poll(f, r.id)).state, 'awaiting');
    const out = await poll(f, r.id, f.ctx.cfg.requestWindowMs + 1000);
    assert.equal(out.state, 'timed_out');
    assert.equal(count(f, 'payments'), 0);
    f.close();
  });

  test('the same success seen twice at the same instant is recorded once (a duplicate callback)', async () => {
    const f = await fixture({ cfg: { pollMinGapMs: 0 } });
    const r = await startPayment(f.ctx, guardian(f), base());
    succeed(f);
    f.clock.advance(2000);
    const [a, b] = await Promise.all([
      refreshRequest(f.ctx, guardian(f), r.id),
      refreshRequest(f.ctx, guardian(f), r.id),
    ]);
    assert.deepEqual([a.state, b.state], ['recorded', 'recorded']);
    assert.equal(count(f, 'payments'), 1);
    assert.equal(count(f, 'receipts'), 1);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('a reload finds the payment that was in flight and carries on', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    const found = recentRequests(f.ctx, guardian(f))[0];
    assert.equal(found?.id, r.id);
    assert.equal(found?.state, 'awaiting');
    succeed(f);
    assert.equal((await poll(f, found?.id as string)).state, 'recorded');
    assert.equal(getRequest(f.ctx, guardian(f), r.id).receiptNumber, 1);
    assert.throws(() => getRequest(f.ctx, guardian(f, f.ids.g2), r.id), /could not find/);
    f.close();
  });

  test('a success that arrives after the term was closed lands on the carried arrears', async () => {
    const f = await fixture();
    const r = await startPayment(
      f.ctx,
      guardian(f),
      base({ split: [{ studentId: f.ids.s1, amount: 5000 }] }),
    );
    closeTerm(f.ctx, f.approver, f.ids.term1);
    succeed(f);
    const out = await poll(f, r.id);
    assert.equal(out.state, 'recorded');
    const ledger = studentLedger(f.ctx, f.bursar, f.ids.s1);
    assert.equal(ledger.lines.find((l) => l.kind === 'arrears_bf')?.paid, 5000);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('money seen first on the statement (account text = the prompt reference) is matched when the gateway confirms it', async () => {
    const f = await fixture();
    const r = await startPayment(
      f.ctx,
      guardian(f),
      base({
        split: [
          { studentId: f.ids.s1, amount: 2000 },
          { studentId: f.ids.s3, amount: 3000 },
        ],
      }),
    );
    importStatement(f.ctx, f.bursar, {
      filename: 's.csv',
      text: `Receipt No.,Completion Time,Paid In,A/C No.\nSTMT123456,2026-11-28 09:00,5000,${r.id}\n`,
    });
    assert.equal(
      listExceptions(f.ctx, f.bursar).length,
      1,
      'held as unidentified: the reference is not an admission number',
    );
    succeed(f, { mpesa_receipt: 'STMT123456' });
    const out = await poll(f, r.id);
    assert.equal(out.state, 'recorded');
    assert.equal(out.receiptNumber, 1);
    assert.equal(listExceptions(f.ctx, f.bursar).length, 0, 'the exception was closed by the match');
    assert.equal(owedNow(f.ctx, f.ids.s3), 12_000 - 3000);
    assert.equal(count(f, 'payments'), 1);
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('a prompt payment first, the statement later: the statement row is a duplicate, not a second payment', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base());
    succeed(f, { mpesa_receipt: 'STMT777777' });
    await poll(f, r.id);
    const s = importStatement(f.ctx, f.bursar, {
      filename: 's.csv',
      text: `Receipt No.,Completion Time,Paid In,A/C No.\nSTMT777777,2026-11-28 09:00,5000,${r.id}\n`,
    });
    assert.equal(s.duplicate, 1);
    assert.equal(count(f, 'payments'), 1);
    f.close();
  });

  test('passes the demo scenario to the mock gateway', async () => {
    const f = await fixture();
    await startPayment(f.ctx, guardian(f), base({ scenario: 'cancelled_by_user' }));
    assert.equal(f.mock.created[0]?.input.scenario, 'cancelled_by_user');
    f.close();
  });
});

describe('the Safaricom sandbox option', () => {
  test('is refused without an acknowledgement, every time', async () => {
    const f = await fixture();
    await assert.rejects(
      startPayment(f.ctx, guardian(f), base({ provider: 'gateway_sandbox' })),
      (e: AppError) => e.field === 'acknowledge',
    );
    await assert.rejects(
      startPayment(f.ctx, guardian(f), base({ provider: 'gateway_sandbox', acknowledgedSandbox: 'yes' })),
      (e: AppError) => e.field === 'acknowledge',
    );
    assert.equal(f.sandbox.created.length, 0);
    f.close();
  });

  test('charges a flat KES 1 whatever was chosen, never sends a scenario, and keeps the result out of every balance', async () => {
    const f = await fixture();
    const before = count(f, 'journal_entries');
    const owed = owedNow(f.ctx, f.ids.s1);
    const r = await startPayment(
      f.ctx,
      guardian(f),
      base({ provider: 'gateway_sandbox', acknowledgedSandbox: true, amount: 5000, scenario: 'success' }),
    );
    assert.equal(r.isTest, true);
    assert.equal(r.charge, 1);
    assert.equal(f.sandbox.created[0]?.input.amount, 1);
    assert.ok(!('scenario' in (f.sandbox.created[0]?.input ?? {})), 'the sandbox gateway rejects a scenario');
    assert.equal(f.mock.created.length, 0, 'the mock gateway was not touched');
    f.sandbox.settle(f.sandbox.last().id, { status: 'succeeded', mpesa_receipt: 'SBXTEST001' });
    f.clock.advance(2000);
    const out = await refreshRequest(f.ctx, guardian(f), r.id);
    assert.equal(out.state, 'test_succeeded');
    assert.equal(out.testReceiptNumber, 1);
    assert.equal(out.receiptNumber, null);
    assert.equal(count(f, 'payments'), 0);
    assert.equal(count(f, 'allocations'), 0);
    assert.equal(count(f, 'receipts'), 0, 'a sandbox test never takes a real receipt number');
    assert.equal(count(f, 'journal_entries'), before);
    assert.equal(owedNow(f.ctx, f.ids.s1), owed);
    assert.equal(f.ctx.db.one<{ amount: number }>('SELECT amount FROM sandbox_receipts')?.amount, 1);
    assert.equal(
      f.ctx.db.one<{ phone_masked: string }>('SELECT phone_masked FROM payment_requests')?.phone_masked,
      '2547****111',
      'only a masked number is kept',
    );
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('test receipts have their own gapless series', async () => {
    const f = await fixture();
    for (let i = 1; i <= 2; i++) {
      const r = await startPayment(
        f.ctx,
        guardian(f),
        base({ provider: 'gateway_sandbox', acknowledgedSandbox: true }),
      );
      f.sandbox.settle(f.sandbox.last().id, { status: 'succeeded', mpesa_receipt: `SBXTEST00${i}` });
      f.clock.advance(2000);
      assert.equal((await refreshRequest(f.ctx, guardian(f), r.id)).testReceiptNumber, i);
    }
    f.close();
  });
});

describe('the in-page simulator', () => {
  test('has no cap, answers after a few seconds and records a SIM receipt', async () => {
    const f = await fixture();
    const r = await startPayment(f.ctx, guardian(f), base({ provider: 'simulator', amount: 20_000 }));
    assert.equal(r.state, 'awaiting');
    assert.equal((await poll(f, r.id, 1000)).state, 'awaiting');
    const out = await poll(f, r.id, 3000);
    assert.equal(out.state, 'recorded');
    assert.match(
      f.ctx.db.one<{ mpesa_receipt: string }>('SELECT mpesa_receipt FROM payments')?.mpesa_receipt ?? '',
      /^SIM[0-9A-F]{7}$/,
    );
    assert.equal(f.ctx.db.one<{ provider: string }>('SELECT provider FROM payments')?.provider, 'simulator');
    assert.ok(ledgerIsSound(verifyLedger(f.ctx)));
    f.close();
  });

  test('ends as cancelled, failed or needing review on those scenarios', async () => {
    const f = await fixture();
    for (const [scenario, state] of [
      ['cancelled_by_user', 'cancelled'],
      ['wrong_pin', 'failed'],
      ['callback_then_query_disagree', 'needs_review'],
    ] as const) {
      const r = await startPayment(f.ctx, guardian(f), base({ provider: 'simulator', scenario }));
      assert.equal((await poll(f, r.id, 4000)).state, state);
    }
    assert.equal(count(f, 'payments'), 0);
    f.close();
  });
});
