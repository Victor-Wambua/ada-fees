import { allocate, type Allocation, type Split } from '../../domain/allocation.ts';
import { AppError } from '../../shared/errors.ts';
import { assertKes } from '../../shared/money.ts';
import { audit } from '../audit.ts';
import { actorId, requireStaff, type Actor, type Ctx } from '../context.ts';
import { post } from '../journal.ts';
import { creditAvailable, openLines } from '../queries.ts';

/** Where the money goes. `unidentified` parks it in suspense until a person chooses a child. */
export type Target =
  | { kind: 'students'; studentIds: number[]; split?: Split[]; creditStudentId: number }
  | { kind: 'unidentified' };

export interface RecordInput {
  channel: 'prompt' | 'paybill';
  provider: 'gateway_mock' | 'simulator' | 'statement';
  amount: number;
  /** The gateway's payment id. Null for a statement row. */
  externalId: string | null;
  /** The M-Pesa receipt. Unique: it is the same money whether it arrives by prompt or on a statement. */
  mpesaReceipt: string;
  payerMasked: string | null;
  accountRef: string | null;
  guardianId: number | null;
  requestId: number | null;
  importId: number | null;
  receivedAt: number;
  target: Target;
}

export interface Recorded {
  paymentId: number;
  receiptNumber: number | null;
  /** True when this money was already on the books: nothing was written. */
  replay: boolean;
  allocations: Allocation[];
}

interface PaymentRow {
  id: number;
  amount: number;
}

function existingPayment(ctx: Ctx, input: RecordInput): { id: number } | undefined {
  return ctx.db.one<{ id: number }>(
    `SELECT id FROM payments WHERE mpesa_receipt = ? OR (external_id IS NOT NULL AND external_id = ?)`,
    input.mpesaReceipt,
    input.externalId,
  );
}

function replayOf(ctx: Ctx, paymentId: number): Recorded {
  const receipt = ctx.db.one<{ number: number }>(
    'SELECT number FROM receipts WHERE payment_id = ?',
    paymentId,
  );
  const allocations = ctx.db
    .all<{ student_id: number; invoice_line_id: number | null; amount: number }>(
      'SELECT student_id, invoice_line_id, amount FROM allocations WHERE payment_id = ? AND reverses_id IS NULL ORDER BY id',
      paymentId,
    )
    .map((a) => ({ studentId: a.student_id, lineId: a.invoice_line_id, amount: a.amount }));
  return { paymentId, receiptNumber: receipt?.number ?? null, replay: true, allocations };
}

/**
 * Puts money on the books, once. Idempotent by gateway payment id and by M-Pesa receipt: recording the same
 * money again (a replayed answer, a reload, two tabs, a prompt that also appears on the statement) returns what
 * is already there and writes nothing. Everything happens in one transaction.
 */
export function recordPayment(ctx: Ctx, actor: Actor, input: RecordInput): Recorded {
  assertKes(input.amount, 'amount');
  return ctx.db.tx(() => {
    const already = existingPayment(ctx, input);
    if (already) return replayOf(ctx, already.id);

    const { lastId: paymentId } = ctx.db.run(
      `INSERT INTO payments (channel, provider, amount, external_id, mpesa_receipt, payer_masked, account_ref,
                             guardian_id, request_id, import_id, received_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.channel,
      input.provider,
      input.amount,
      input.externalId,
      input.mpesaReceipt,
      input.payerMasked,
      input.accountRef,
      input.guardianId,
      input.requestId,
      input.importId,
      input.receivedAt,
      ctx.clock.now(),
    );
    audit(ctx, actor, 'payment.recorded', 'payment', paymentId, {
      amount: input.amount,
      channel: input.channel,
      provider: input.provider,
      receipt: input.mpesaReceipt,
    });

    if (input.target.kind === 'unidentified') {
      post(
        ctx,
        actor,
        {
          kind: 'payment_unidentified',
          refType: 'payment',
          refId: paymentId,
          memo: `Receipt ${input.mpesaReceipt} held until a child is chosen`,
        },
        [
          { account: '1000', debit: input.amount },
          { account: '2100', credit: input.amount },
        ],
      );
      return { paymentId, receiptNumber: null, replay: false, allocations: [] };
    }
    const done = allocatePayment(ctx, actor, paymentId, input.target, false);
    return { paymentId, receiptNumber: done.receiptNumber, replay: false, allocations: done.allocations };
  });
}

/**
 * Allocates a payment to children's open lines, writes the allocations, the journal entry and the receipt.
 * `fromSuspense` is true when the money was parked as unidentified and a person has now chosen a child.
 */
export function allocatePayment(
  ctx: Ctx,
  actor: Actor,
  paymentId: number,
  target: Extract<Target, { kind: 'students' }>,
  fromSuspense: boolean,
): { allocations: Allocation[]; receiptNumber: number } {
  const payment = ctx.db.one<PaymentRow>('SELECT id, amount FROM payments WHERE id = ?', paymentId);
  if (!payment) throw new AppError('not_found', 'That payment does not exist.');
  const lines = openLines(ctx, target.studentIds);
  const allocations = allocate({
    amount: payment.amount,
    lines,
    creditStudentId: target.creditStudentId,
    ...(target.split ? { split: target.split } : {}),
  });

  const now = ctx.clock.now();
  let fee = 0;
  let credit = 0;
  for (const a of allocations) {
    ctx.db.run(
      `INSERT INTO allocations (payment_id, student_id, invoice_line_id, kind, amount, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      paymentId,
      a.studentId,
      a.lineId,
      a.lineId === null ? 'credit' : 'fee',
      a.amount,
      now,
    );
    if (a.lineId === null) credit += a.amount;
    else fee += a.amount;
  }
  post(
    ctx,
    actor,
    {
      kind: fromSuspense ? 'payment_identified' : 'payment',
      refType: 'payment',
      refId: paymentId,
      memo: fromSuspense ? 'Unidentified receipt applied to a child' : 'Payment applied to fees',
    },
    [
      fromSuspense ? { account: '2100', debit: payment.amount } : { account: '1000', debit: payment.amount },
      { account: '1100', credit: fee },
      { account: '2000', credit },
    ],
  );
  const receiptNumber = issueReceipt(ctx, actor, paymentId, allocations);
  audit(ctx, actor, 'payment.allocated', 'payment', paymentId, {
    receipt: receiptNumber,
    fee,
    credit,
    children: [...new Set(allocations.map((a) => a.studentId))].length,
  });
  return { allocations, receiptNumber };
}

interface SnapshotLine {
  lineId: number | null;
  term: string;
  head: string;
  amount: number;
  balanceAfter: number;
}
export interface ReceiptSnapshot {
  children: {
    studentId: number;
    lines: SnapshotLine[];
    creditAdded: number;
    balanceAfter: number;
    creditAfter: number;
  }[];
}

/**
 * Numbers the receipt (a trigger insists on max + 1, so there are no gaps) and keeps a snapshot of what it covered.
 * The snapshot holds ids and amounts only; names are read live, so anonymising a child later does not need an edit
 * to an immutable row.
 */
function issueReceipt(ctx: Ctx, actor: Actor, paymentId: number, allocations: Allocation[]): number {
  const next = ctx.db.one<{ n: number }>('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM receipts')?.n ?? 1;
  const byChild = new Map<number, Allocation[]>();
  for (const a of allocations) byChild.set(a.studentId, [...(byChild.get(a.studentId) ?? []), a]);
  const children: ReceiptSnapshot['children'] = [];
  for (const [studentId, list] of [...byChild].sort((a, b) => a[0] - b[0])) {
    const lines: SnapshotLine[] = list
      .filter((a) => a.lineId !== null)
      .map((a) => {
        const row = ctx.db.one<{ term: string; head: string; balance: number }>(
          `SELECT t.name AS term, h.name AS head, (b.invoiced - b.allocated - b.credit_applied - b.waived - b.carried) AS balance
           FROM line_balances b JOIN terms t ON t.id = b.term_id JOIN fee_heads h ON h.id = b.fee_head_id
           WHERE b.line_id = ?`,
          a.lineId as number,
        ) as { term: string; head: string; balance: number };
        return {
          lineId: a.lineId,
          term: row.term,
          head: row.head,
          amount: a.amount,
          balanceAfter: row.balance,
        };
      });
    const owed = openLines(ctx, [studentId]).reduce((n, l) => n + l.balance, 0);
    children.push({
      studentId,
      lines,
      creditAdded: list.filter((a) => a.lineId === null).reduce((n, a) => n + a.amount, 0),
      balanceAfter: owed,
      creditAfter: creditAvailable(ctx, studentId),
    });
  }
  const snapshot: ReceiptSnapshot = { children };
  ctx.db.run(
    'INSERT INTO receipts (number, payment_id, issued_at, issued_by, snapshot) VALUES (?, ?, ?, ?, ?)',
    next,
    paymentId,
    ctx.clock.now(),
    actorId(actor.kind === 'staff' ? actor : { kind: 'system', name: 'system' }),
    JSON.stringify(snapshot),
  );
  return next;
}

/**
 * Voids a receipt: a new row, never an edit. The allocations are reversed by negative rows that point at the ones
 * they cancel, and the journal gets the mirror entry. The receipt number stays in the sequence and shows as void.
 * Refused when the money has already moved on (a closed term, or credit already applied): then the fix is a
 * decision for the approver, not an automatic reversal.
 */
export function voidReceipt(ctx: Ctx, actor: Actor, receiptNumber: number, reason: string): void {
  const staff = requireStaff(actor, ['approver']);
  const why = reason.trim();
  if (why.length < 5 || why.length > 200) {
    throw new AppError('validation', 'Say why in 5 to 200 characters.', { field: 'reason' });
  }
  ctx.db.tx(() => {
    const receipt = ctx.db.one<{ id: number; payment_id: number }>(
      'SELECT id, payment_id FROM receipts WHERE number = ?',
      receiptNumber,
    );
    if (!receipt) throw new AppError('not_found', 'There is no such receipt.');
    if (ctx.db.one('SELECT 1 FROM receipt_voids WHERE receipt_id = ?', receipt.id)) {
      throw new AppError('conflict', 'This receipt has already been voided.');
    }
    const originals = ctx.db.all<{
      id: number;
      student_id: number;
      invoice_line_id: number | null;
      kind: 'fee' | 'credit';
      amount: number;
    }>(
      'SELECT id, student_id, invoice_line_id, kind, amount FROM allocations WHERE payment_id = ? AND reverses_id IS NULL ORDER BY id',
      receipt.payment_id,
    );
    const closed = ctx.db.one(
      `SELECT 1 FROM allocations a JOIN invoice_lines l ON l.id = a.invoice_line_id JOIN terms t ON t.id = l.term_id
       WHERE a.payment_id = ? AND t.status = 'closed'`,
      receipt.payment_id,
    );
    if (closed) {
      throw new AppError(
        'term_closed',
        'This receipt paid a term that is now closed, so it cannot be voided here. Ask the approver to record a correction.',
      );
    }
    const payment = ctx.db.one<{ amount: number }>(
      'SELECT amount FROM payments WHERE id = ?',
      receipt.payment_id,
    ) as { amount: number };
    const now = ctx.clock.now();
    let fee = 0;
    let credit = 0;
    for (const o of originals) {
      try {
        ctx.db.run(
          `INSERT INTO allocations (payment_id, student_id, invoice_line_id, kind, amount, reverses_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          receipt.payment_id,
          o.student_id,
          o.invoice_line_id,
          o.kind,
          -o.amount,
          o.id,
          now,
        );
      } catch (err) {
        if (err instanceof Error && /credit would go below zero/.test(err.message)) {
          throw new AppError(
            'conflict',
            'Part of this payment was credit that has already been applied to an invoice, so it cannot be voided.',
          );
        }
        throw err;
      }
      if (o.kind === 'fee') fee += o.amount;
      else credit += o.amount;
    }
    post(
      ctx,
      actor,
      {
        kind: 'receipt_void',
        refType: 'receipt',
        refId: receipt.id,
        memo: `Receipt ${receiptNumber} voided`,
      },
      [
        { account: '1100', debit: fee },
        { account: '2000', debit: credit },
        { account: '1000', credit: payment.amount },
      ],
    );
    ctx.db.run(
      'INSERT INTO receipt_voids (receipt_id, reason, voided_by, voided_at) VALUES (?, ?, ?, ?)',
      receipt.id,
      why,
      staff.id,
      now,
    );
    audit(ctx, actor, 'receipt.voided', 'receipt', receipt.id, {
      number: receiptNumber,
      reason: why,
      amount: payment.amount,
    });
  });
}
