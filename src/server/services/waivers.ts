import { AppError } from '../../shared/errors.ts';
import { assertKes, formatKes } from '../../shared/money.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { post } from '../journal.ts';
import { BALANCE_SQL } from '../queries.ts';

export interface WaiverRow {
  id: number;
  student_id: number;
  invoice_line_id: number;
  kind: 'bursary' | 'waiver';
  amount: number;
  reason: string;
  status: 'requested' | 'approved' | 'rejected';
  requested_by: number;
  requested_at: number;
  decided_by: number | null;
  decided_at: number | null;
  decision_note: string | null;
}

const reasonOf = (v: unknown, field = 'reason'): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length < 5 || t.length > 200)
    throw new AppError('validation', 'Say why in 5 to 200 characters.', { field });
  return t;
};

function lineBalance(
  ctx: Ctx,
  lineId: number,
): { balance: number; studentId: number; termStatus: string } | undefined {
  return ctx.db.one<{ balance: number; studentId: number; termStatus: string }>(
    `SELECT ${BALANCE_SQL} AS balance, b.student_id AS studentId, t.status AS termStatus
     FROM line_balances b JOIN terms t ON t.id = b.term_id WHERE b.line_id = ?`,
    lineId,
  );
}

/** A bursar asks for a bursary or waiver on one invoice line. Nothing changes until an approver agrees. */
export function requestWaiver(
  ctx: Ctx,
  actor: Actor,
  input: { invoiceLineId: number; kind: unknown; amount: unknown; reason: unknown },
): number {
  const staff = requireStaff(actor, ['bursar']);
  const amount = assertKes(input.amount, 'amount');
  const reason = reasonOf(input.reason);
  const kind = input.kind;
  if (kind !== 'bursary' && kind !== 'waiver')
    throw new AppError('validation', 'Choose bursary or waiver.', { field: 'kind' });
  return ctx.db.tx(() => {
    const line = lineBalance(ctx, input.invoiceLineId);
    if (!line) throw new AppError('not_found', 'That invoice line does not exist.');
    if (line.termStatus === 'closed')
      throw new AppError(
        'term_closed',
        'That term is closed. Ask for it on the line the balance was carried to.',
      );
    if (amount > line.balance) {
      throw new AppError(
        'validation',
        `The amount is more than the ${formatKes(line.balance)} still owed on this line.`,
        { field: 'amount' },
      );
    }
    const id = ctx.db.run(
      `INSERT INTO waivers (student_id, invoice_line_id, kind, amount, reason, requested_by, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      line.studentId,
      input.invoiceLineId,
      kind,
      amount,
      reason,
      staff.id,
      ctx.clock.now(),
    ).lastId;
    audit(ctx, actor, 'waiver.requested', 'waiver', id, { amount, kind, line: input.invoiceLineId });
    return id;
  });
}

/**
 * An approver decides a request. They cannot be the person who made it (a database check says so too). Approving
 * posts the reduction as its own journal entry and shows on the invoice as its own line.
 */
export function decideWaiver(
  ctx: Ctx,
  actor: Actor,
  waiverId: number,
  decision: 'approve' | 'reject',
  note: unknown,
): void {
  const staff = requireStaff(actor, ['approver']);
  if (decision !== 'approve' && decision !== 'reject')
    throw new AppError('validation', 'Choose approve or reject.');
  const text =
    decision === 'reject'
      ? reasonOf(note, 'note')
      : typeof note === 'string'
        ? note.trim().slice(0, 200)
        : '';
  ctx.db.tx(() => {
    const w = ctx.db.one<WaiverRow>('SELECT * FROM waivers WHERE id = ?', waiverId);
    if (!w) throw new AppError('not_found', 'That request does not exist.');
    if (w.status !== 'requested') throw new AppError('conflict', `This request was already ${w.status}.`);
    if (w.requested_by === staff.id)
      throw new AppError(
        'forbidden',
        'A request has to be decided by someone other than the person who made it.',
      );
    if (decision === 'approve') {
      const line = lineBalance(ctx, w.invoice_line_id);
      if (!line || line.termStatus === 'closed') throw new AppError('term_closed', 'That term is closed.');
      if (w.amount > line.balance) {
        throw new AppError(
          'conflict',
          `Only ${formatKes(line.balance)} is still owed on this line, less than the ${formatKes(w.amount)} asked for. Reject it and ask for the right amount.`,
        );
      }
    }
    ctx.db.run(
      'UPDATE waivers SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?',
      decision === 'approve' ? 'approved' : 'rejected',
      staff.id,
      ctx.clock.now(),
      text || null,
      waiverId,
    );
    if (decision === 'approve') {
      post(ctx, actor, { kind: 'waiver', refType: 'waiver', refId: waiverId, memo: `${w.kind} approved` }, [
        { account: '5000', debit: w.amount },
        { account: '1100', credit: w.amount },
      ]);
    }
    audit(ctx, actor, `waiver.${decision === 'approve' ? 'approved' : 'rejected'}`, 'waiver', waiverId, {
      amount: w.amount,
    });
  });
}

export function listWaivers(ctx: Ctx, actor: Actor, status?: string) {
  requireStaff(actor, ['bursar', 'approver', 'viewer']);
  return ctx.db.all<
    WaiverRow & {
      admission: string;
      first_name: string;
      head: string;
      term: string;
      requester: string;
      decider: string | null;
    }
  >(
    `SELECT w.*, s.admission_no AS admission, s.first_name, h.name AS head, t.name AS term,
            ru.display_name AS requester, du.display_name AS decider
     FROM waivers w
     JOIN students s ON s.id = w.student_id
     JOIN invoice_lines l ON l.id = w.invoice_line_id
     JOIN fee_heads h ON h.id = l.fee_head_id
     JOIN terms t ON t.id = l.term_id
     JOIN users ru ON ru.id = w.requested_by
     LEFT JOIN users du ON du.id = w.decided_by
     ${status ? 'WHERE w.status = ?' : ''}
     ORDER BY CASE w.status WHEN 'requested' THEN 0 ELSE 1 END, w.id DESC`,
    ...(status ? [status] : []),
  );
}
