import { defaultSplit, type Split } from '../../domain/allocation.ts';
import { AppError } from '../../shared/errors.ts';
import { assertKes, formatKes, maskPhone, normalisePhone } from '../../shared/money.ts';
import { audit } from '../audit.ts';
import { requireGuardian, SYSTEM, type Actor, type Ctx } from '../context.ts';
import { newReference, newToken } from '../crypto.ts';
import { GatewayError, type GatewayMode, type GatewayPayment } from '../gateway/types.ts';
import { openLines, requireStudent } from '../queries.ts';
import { ledgerFor, type StudentLedger } from './reports.ts';
import { allocatePayment, recordPayment } from './payments.ts';

export interface GuardianOverview {
  guardian: { name: string };
  children: StudentLedger[];
}

function childrenOf(ctx: Ctx, guardianId: number) {
  return ctx.db.all<{ student_id: number }>(
    `SELECT gs.student_id FROM guardian_students gs JOIN students s ON s.id = gs.student_id
     WHERE gs.guardian_id = ? AND s.status = 'active' ORDER BY gs.student_id`,
    guardianId,
  );
}

/** Only the guardian's own children, and only what a parent should see: admission number, first name, the money. */
export function guardianOverview(ctx: Ctx, actor: Actor): GuardianOverview {
  const g = requireGuardian(actor);
  const children = childrenOf(ctx, g.id).map((c) => ledgerFor(ctx, requireStudent(ctx, c.student_id)));
  return { guardian: { name: g.name }, children };
}

export type RequestState =
  | 'created'
  | 'sending'
  | 'awaiting'
  | 'recorded'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'needs_review'
  | 'mismatch'
  | 'test_succeeded';

export interface RequestView {
  id: string;
  state: RequestState;
  provider: GatewayMode;
  amount: number;
  charge: number;
  isTest: boolean;
  phoneMasked: string;
  resultText: string | null;
  receiptNumber: number | null;
  testReceiptNumber: number | null;
  createdAt: number;
  /** The gateway could not be reached: nothing is known to have been sent, and trying again is safe. */
  needsRetry: boolean;
  /** True while a person (not this app) must look at it. */
  inReview: boolean;
}

interface RequestRow {
  id: number;
  public_id: string;
  guardian_id: number;
  provider: GatewayMode;
  amount: number;
  charge: number;
  is_test: number;
  phone_masked: string;
  split_json: string;
  credit_student_id: number;
  create_key: string;
  gateway_key: string;
  gateway_payment_id: string | null;
  state: RequestState;
  result_text: string | null;
  mpesa_receipt: string | null;
  payment_id: number | null;
  created_at: number;
  updated_at: number;
  last_polled_at: number;
  retry_after_until: number;
}

const TERMINAL: RequestState[] = [
  'recorded',
  'failed',
  'cancelled',
  'timed_out',
  'needs_review',
  'mismatch',
  'test_succeeded',
];

function view(ctx: Ctx, r: RequestRow): RequestView {
  const receipt = r.payment_id
    ? ctx.db.one<{ number: number }>('SELECT number FROM receipts WHERE payment_id = ?', r.payment_id)
    : undefined;
  const test = r.is_test
    ? ctx.db.one<{ number: number }>('SELECT number FROM sandbox_receipts WHERE request_id = ?', r.id)
    : undefined;
  return {
    id: r.public_id,
    state: r.state,
    provider: r.provider,
    amount: r.amount,
    charge: r.charge,
    isTest: r.is_test === 1,
    phoneMasked: r.phone_masked,
    resultText: r.result_text,
    receiptNumber: receipt?.number ?? null,
    testReceiptNumber: test?.number ?? null,
    createdAt: r.created_at,
    needsRetry: r.state === 'sending' && r.gateway_payment_id === null,
    inReview: r.state === 'needs_review' || r.state === 'mismatch',
  };
}

const requestRow = (ctx: Ctx, publicId: string, guardianId: number): RequestRow => {
  const r = ctx.db.one<RequestRow>(
    'SELECT * FROM payment_requests WHERE public_id = ? AND guardian_id = ?',
    publicId,
    guardianId,
  );
  if (!r) throw new AppError('not_found', 'We could not find that payment.');
  return r;
};

export interface StartInput {
  amount: unknown;
  phone: unknown;
  provider: unknown;
  split?: { studentId: number; amount: number }[];
  scenario?: unknown;
  createKey: unknown;
  /** Required for the sandbox, and asked again every time: it is never remembered. */
  acknowledgedSandbox?: unknown;
}

const PROVIDERS: GatewayMode[] = ['gateway_mock', 'gateway_sandbox', 'simulator'];

/**
 * Starts a prompt for a guardian. The request and its idempotency keys are written down BEFORE the gateway is
 * called, so a reload or a retry after a dropped connection finds the same request and the gateway replays the same
 * payment instead of sending a second prompt. Nothing is recorded as money here: that waits for the gateway to say
 * `succeeded`.
 */
export async function startPayment(ctx: Ctx, actor: Actor, input: StartInput): Promise<RequestView> {
  const g = requireGuardian(actor);
  const key = typeof input.createKey === 'string' ? input.createKey : '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key))
    throw new AppError('validation', 'The request is missing its safety key. Reload the page and try again.');

  const prior = ctx.db.one<RequestRow>('SELECT * FROM payment_requests WHERE create_key = ?', key);
  if (prior) {
    if (prior.guardian_id !== g.id) throw new AppError('conflict', 'That request key is already in use.');
    return view(ctx, prior);
  }

  const provider = input.provider as GatewayMode;
  if (!PROVIDERS.includes(provider))
    throw new AppError('validation', 'Choose how to pay.', { field: 'provider' });
  const phone = typeof input.phone === 'string' ? normalisePhone(input.phone) : null;
  if (!phone)
    throw new AppError('validation', 'Enter your own Kenyan mobile number, for example 0712 000 111.', {
      field: 'phone',
    });
  const isTest = provider === 'gateway_sandbox';
  if (isTest && input.acknowledgedSandbox !== true) {
    throw new AppError(
      'validation',
      'Confirm that you understand this sends a real prompt to the number you entered.',
      { field: 'acknowledge' },
    );
  }

  const kids = childrenOf(ctx, g.id).map((c) => c.student_id);
  if (kids.length === 0) throw new AppError('not_found', 'No children are linked to this account.');
  const amount = isTest ? ctx.cfg.sandboxCharge : assertKes(input.amount, 'amount');
  let split: Split[] = [];
  if (!isTest) {
    if (input.split && input.split.length > 0) {
      for (const s of input.split) {
        if (!kids.includes(s.studentId))
          throw new AppError('forbidden', 'You can only pay for your own children.');
      }
      split = input.split;
      const total = split.reduce((a, s) => a + s.amount, 0);
      if (total !== amount)
        throw new AppError(
          'validation',
          `The amounts for each child add up to ${formatKes(total)}, not ${formatKes(amount)}.`,
          { field: 'split' },
        );
    } else {
      split = defaultSplit(amount, openLines(ctx, kids), kids);
    }
  }

  // The gateway's own limit is checked first, so a refusal does not leave a half-made request behind.
  const gateway = ctx.gateways[provider];
  if (!isTest) {
    try {
      const cfg = await gateway.config();
      const cap = cfg.limits.publishable_key_max_amount;
      if (amount > cap) {
        throw new AppError(
          'validation',
          `This gateway takes up to ${formatKes(cap)} for one prompt. Choose ${formatKes(cap)} or less, or use the offline simulator for a larger amount.`,
          { field: 'amount' },
        );
      }
    } catch (err) {
      if (err instanceof GatewayError)
        throw new AppError(
          'gateway_unreachable',
          'We could not reach the payment gateway. Nothing was sent. Try again, or use the offline simulator.',
        );
      throw err;
    }
  }

  const publicId = newReference();
  const now = ctx.clock.now();
  const row = ctx.db.tx(() => {
    const dup = ctx.db.one<RequestRow>('SELECT * FROM payment_requests WHERE create_key = ?', key);
    if (dup) return dup;
    const id = ctx.db.run(
      `INSERT INTO payment_requests (public_id, guardian_id, provider, amount, charge, is_test, phone_masked, split_json, credit_student_id,
                                     create_key, gateway_key, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?)`,
      publicId,
      g.id,
      provider,
      amount,
      amount,
      isTest ? 1 : 0,
      maskPhone(phone),
      JSON.stringify(split),
      (split[0]?.studentId ?? kids[0]) as number,
      key,
      `ada-${publicId}-${newToken().slice(0, 10)}`,
      now,
      now,
    ).lastId;
    audit(ctx, actor, 'payment.requested', 'payment_request', id, { amount, provider });
    return ctx.db.one<RequestRow>('SELECT * FROM payment_requests WHERE id = ?', id) as RequestRow;
  });
  return send(ctx, actor, row, phone, typeof input.scenario === 'string' ? input.scenario : undefined);
}

async function send(
  ctx: Ctx,
  actor: Actor,
  row: RequestRow,
  phone: string,
  scenario?: string,
): Promise<RequestView> {
  try {
    const { payment } = await ctx.gateways[row.provider].createPayment(
      {
        amount: row.charge,
        phone,
        reference: row.public_id,
        description: 'School fees',
        ...(scenario && row.provider !== 'gateway_sandbox' ? { scenario } : {}),
      },
      row.gateway_key,
    );
    ctx.db.run(
      'UPDATE payment_requests SET gateway_payment_id = ?, state = ?, updated_at = ? WHERE id = ?',
      payment.id,
      'awaiting',
      ctx.clock.now(),
      row.id,
    );
    return apply(ctx, actor, reload(ctx, row.id), payment);
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    if (err.kind === 'unreachable' || err.kind === 'server') {
      // Unknown whether the gateway got it. The request stays 'sending' with its key; retrying replays safely.
      return view(ctx, reload(ctx, row.id));
    }
    if (err.kind === 'rate_limited') {
      ctx.db.run(
        'UPDATE payment_requests SET retry_after_until = ? WHERE id = ?',
        ctx.clock.now() + (err.retryAfterSec ?? 30) * 1000,
        row.id,
      );
      return view(ctx, reload(ctx, row.id));
    }
    ctx.db.run(
      'UPDATE payment_requests SET state = ?, result_text = ?, updated_at = ? WHERE id = ?',
      'failed',
      safeText(err),
      ctx.clock.now(),
      row.id,
    );
    return view(ctx, reload(ctx, row.id));
  }
}

const safeText = (err: GatewayError): string => {
  switch (err.kind) {
    case 'phone_not_approved':
      return 'This gateway only sends prompts to numbers its owner has approved.';
    case 'over_cap':
      return "The amount is above this gateway's limit.";
    case 'reference_pending':
      return 'A prompt for this payment is already waiting.';
    default:
      return 'The gateway did not accept this payment. Nothing was charged.';
  }
};

const reload = (ctx: Ctx, id: number): RequestRow =>
  ctx.db.one<RequestRow>('SELECT * FROM payment_requests WHERE id = ?', id) as RequestRow;

/**
 * Asks the gateway where a payment stands and moves the request on. Called by the page every second or two; it
 * will not ask the gateway more often than the configured gap, and it honours Retry-After. A request that never
 * reached the gateway is re-sent with the same key. `payment.status` is the only truth.
 */
export async function refreshRequest(
  ctx: Ctx,
  actor: Actor,
  publicId: string,
  retryPhone?: string,
): Promise<RequestView> {
  const g = requireGuardian(actor);
  const row = requestRow(ctx, publicId, g.id);
  if (TERMINAL.includes(row.state)) return view(ctx, row);
  const now = ctx.clock.now();
  if (row.state === 'sending' && row.gateway_payment_id === null) {
    const phone = retryPhone ? normalisePhone(retryPhone) : null;
    if (!phone) return view(ctx, row);
    if (row.retry_after_until > now) return view(ctx, row);
    if (now - row.created_at > ctx.cfg.requestWindowMs) {
      ctx.db.run(
        `UPDATE payment_requests SET state = 'timed_out', result_text = ?, updated_at = ? WHERE id = ?`,
        'The gateway could not be reached in time. Nothing was charged.',
        now,
        row.id,
      );
      return view(ctx, reload(ctx, row.id));
    }
    return send(ctx, actor, row, phone);
  }
  if (row.gateway_payment_id === null) return view(ctx, row);
  if (row.retry_after_until > now || now - row.last_polled_at < ctx.cfg.pollMinGapMs) return view(ctx, row);
  ctx.db.run('UPDATE payment_requests SET last_polled_at = ? WHERE id = ?', now, row.id);
  try {
    const payment = await ctx.gateways[row.provider].getPayment(row.gateway_payment_id);
    return apply(ctx, actor, reload(ctx, row.id), payment);
  } catch (err) {
    if (!(err instanceof GatewayError)) throw err;
    if (err.kind === 'rate_limited')
      ctx.db.run(
        'UPDATE payment_requests SET retry_after_until = ? WHERE id = ?',
        now + (err.retryAfterSec ?? 30) * 1000,
        row.id,
      );
    if (now - row.created_at > ctx.cfg.requestWindowMs) {
      ctx.db.run(
        `UPDATE payment_requests SET state = 'timed_out', result_text = ?, updated_at = ? WHERE id = ?`,
        'No answer was received. If money left your phone, contact the school office with the M-Pesa message.',
        now,
        row.id,
      );
    }
    return view(ctx, reload(ctx, row.id));
  }
}

function apply(ctx: Ctx, actor: Actor, row: RequestRow, payment: GatewayPayment): RequestView {
  const now = ctx.clock.now();
  switch (payment.status) {
    case 'pending':
      return view(ctx, row);
    case 'succeeded':
      return settle(ctx, actor, row, payment);
    case 'needs_review': {
      ctx.db.tx(() => {
        ctx.db.run(
          `UPDATE payment_requests SET state = 'needs_review', result_text = ?, mpesa_receipt = ?, updated_at = ? WHERE id = ?`,
          'The gateway could not confirm this payment on its own. The school will check it.',
          payment.mpesa_receipt ?? null,
          now,
          row.id,
        );
        raiseException(
          ctx,
          row,
          'gateway_review',
          `The gateway marked this prompt "needs review" (${payment.flags.join(', ') || 'no flag'}). It is not recorded as money received. Check the paybill statement for the M-Pesa receipt${payment.mpesa_receipt ? ` ${payment.mpesa_receipt}` : ''}; if it is there, importing the statement records it.`,
          payment.mpesa_receipt ?? null,
        );
      });
      return view(ctx, reload(ctx, row.id));
    }
    default: {
      const state: RequestState =
        payment.status === 'failed' ? 'failed' : payment.status === 'cancelled' ? 'cancelled' : 'timed_out';
      ctx.db.run(
        'UPDATE payment_requests SET state = ?, result_text = ?, updated_at = ? WHERE id = ?',
        state,
        payment.result_desc ?? null,
        now,
        row.id,
      );
      return view(ctx, reload(ctx, row.id));
    }
  }
}

function raiseException(
  ctx: Ctx,
  row: RequestRow,
  kind: 'gateway_review' | 'gateway_mismatch',
  detail: string,
  receipt: string | null,
): void {
  if (ctx.db.one(`SELECT 1 FROM exceptions WHERE request_id = ? AND kind = ?`, row.id, kind)) return;
  ctx.db.run(
    `INSERT INTO exceptions (kind, request_id, receipt, amount, account_raw, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    kind,
    row.id,
    receipt,
    row.charge,
    row.public_id,
    detail,
    ctx.clock.now(),
  );
}

/**
 * The gateway says the payment succeeded. Before it counts as money received, what it says must match what was
 * asked: the amount, the reference, the currency, and an M-Pesa receipt must exist. Any difference is a person's
 * problem, not a payment.
 */
function settle(ctx: Ctx, actor: Actor, row: RequestRow, payment: GatewayPayment): RequestView {
  const now = ctx.clock.now();
  const problems: string[] = [];
  if (payment.amount !== row.charge) problems.push(`amount ${payment.amount} (asked for ${row.charge})`);
  if (payment.reference !== row.public_id) problems.push('reference');
  if (payment.currency !== 'KES') problems.push('currency');
  if (!payment.mpesa_receipt) problems.push('no M-Pesa receipt');
  if (problems.length > 0) {
    ctx.db.tx(() => {
      ctx.db.run(
        `UPDATE payment_requests SET state = 'mismatch', result_text = ?, updated_at = ? WHERE id = ?`,
        'The gateway answer did not match the request. The school will check it.',
        now,
        row.id,
      );
      raiseException(
        ctx,
        row,
        'gateway_mismatch',
        `The gateway said succeeded, but its answer differs from the request: ${problems.join(', ')}. Nothing was recorded.`,
        payment.mpesa_receipt ?? null,
      );
    });
    return view(ctx, reload(ctx, row.id));
  }
  const receipt = payment.mpesa_receipt as string;

  if (row.is_test) {
    ctx.db.tx(() => {
      const next =
        ctx.db.one<{ n: number }>('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM sandbox_receipts')?.n ?? 1;
      if (!ctx.db.one('SELECT 1 FROM sandbox_receipts WHERE request_id = ?', row.id)) {
        ctx.db.run(
          'INSERT INTO sandbox_receipts (number, request_id, mpesa_receipt, amount, created_at) VALUES (?, ?, ?, 1, ?)',
          next,
          row.id,
          receipt,
          now,
        );
      }
      ctx.db.run(
        `UPDATE payment_requests SET state = 'test_succeeded', mpesa_receipt = ?, result_text = ?, updated_at = ? WHERE id = ?`,
        receipt,
        'Sandbox test succeeded. Nothing was applied to any balance.',
        now,
        row.id,
      );
      audit(ctx, actor, 'payment.sandbox_test', 'payment_request', row.id, {});
    });
    return view(ctx, reload(ctx, row.id));
  }

  ctx.db.tx(() => {
    const split = JSON.parse(row.split_json) as Split[];
    const target = {
      kind: 'students' as const,
      studentIds: split.map((s) => s.studentId),
      split,
      creditStudentId: row.credit_student_id,
    };
    const provider = row.provider === 'simulator' ? 'simulator' : 'gateway_mock';
    const rec = recordPayment(ctx, SYSTEM, {
      channel: 'prompt',
      provider,
      amount: row.charge,
      externalId: payment.id,
      mpesaReceipt: receipt,
      payerMasked: payment.phone_masked,
      accountRef: row.public_id,
      guardianId: row.guardian_id,
      requestId: row.id,
      importId: null,
      receivedAt: now,
      target,
    });
    let receiptNumber = rec.receiptNumber;
    if (rec.replay && rec.receiptNumber === null) {
      // The same money arrived first on a statement, where its account text (our reference) matched no child, so it
      // is parked as unidentified. This request knows who it was for: allocate it now.
      receiptNumber = allocatePayment(ctx, SYSTEM, rec.paymentId, target, true).receiptNumber;
      ctx.db.run(
        `UPDATE exceptions SET status = 'resolved', decided_at = ?, note = ? WHERE payment_id = ? AND status = 'open'`,
        now,
        `Matched by prompt request ${row.public_id}`,
        rec.paymentId,
      );
    }
    ctx.db.run(
      `UPDATE payment_requests SET state = 'recorded', mpesa_receipt = ?, payment_id = ?, result_text = ?, updated_at = ? WHERE id = ?`,
      receipt,
      rec.paymentId,
      'Payment received.',
      now,
      row.id,
    );
    audit(ctx, actor, 'payment.confirmed', 'payment_request', row.id, {
      receipt: receiptNumber,
      replay: rec.replay,
    });
  });
  return view(ctx, reload(ctx, row.id));
}

export function getRequest(ctx: Ctx, actor: Actor, publicId: string): RequestView {
  const g = requireGuardian(actor);
  return view(ctx, requestRow(ctx, publicId, g.id));
}

/** The guardian's recent requests, newest first, so a reload can find a payment that was in flight. */
export function recentRequests(ctx: Ctx, actor: Actor): RequestView[] {
  const g = requireGuardian(actor);
  return ctx.db
    .all<RequestRow>('SELECT * FROM payment_requests WHERE guardian_id = ? ORDER BY id DESC LIMIT 5', g.id)
    .map((r) => view(ctx, r));
}
