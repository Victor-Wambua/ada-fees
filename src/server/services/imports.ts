import { normaliseAccount, suggest, type Suggestion } from '../../domain/fuzzy.ts';
import { parseStatement, StatementError } from '../../domain/statement.ts';
import { AppError } from '../../shared/errors.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { sha256Hex } from '../crypto.ts';
import { studentByAdmission } from '../queries.ts';
import { allocatePayment, recordPayment } from './payments.ts';

export interface ImportSummary {
  importId: number;
  rows: number;
  applied: number;
  duplicate: number;
  exception: number;
  skipped: number;
  invalid: number;
}

type RowOutcome = 'applied' | 'duplicate' | 'exception' | 'skipped' | 'invalid';

interface PendingException {
  kind: 'unmatched_account' | 'invalid_row';
  paymentId: number | null;
  receipt: string | null;
  amount: number | null;
  accountRaw: string | null;
  detail: string;
  suggestions: unknown[];
}

const compactSuggestion = (s: Suggestion) => ({
  studentId: s.id,
  admission: s.admission,
  distance: s.distance,
  reason: s.reason,
  ambiguous: s.ambiguous,
});

/**
 * Applies a paybill statement. A row is applied on its own only when the account text equals an admission number
 * (ignoring case, spaces and separators). Anything else is recorded as received but unidentified, with suggestions
 * for a person to choose from. Importing the same file again changes nothing: a receipt already on the books is a
 * duplicate, which is also how a prompt payment that appears on the statement is recognised as the same money.
 */
export function importStatement(
  ctx: Ctx,
  actor: Actor,
  input: { filename: string; text: string },
): ImportSummary {
  const staff = requireStaff(actor, ['bursar']);
  let parsed;
  try {
    parsed = parseStatement(input.text);
  } catch (err) {
    if (err instanceof StatementError) throw new AppError('validation', err.message, { field: 'file' });
    throw err;
  }
  const filename = input.filename.trim().slice(0, 80) || 'statement.csv';

  return ctx.db.tx(() => {
    const importId = ctx.db.one<{ n: number }>('SELECT COALESCE(MAX(id), 0) + 1 AS n FROM imports')?.n ?? 1;
    const outcomes: {
      line: number;
      receipt: string | null;
      amount: number | null;
      account: string | null;
      outcome: RowOutcome;
      paymentId: number | null;
      note: string | null;
    }[] = [];
    const pending: PendingException[] = [];
    const candidates = ctx.db
      .all<{ id: number; admission_no: string }>(
        `SELECT id, admission_no FROM students WHERE status = 'active'`,
      )
      .map((s) => ({ id: s.id, admission: s.admission_no }));

    for (const row of parsed.rows) {
      const student = studentByAdmission(ctx, row.accountRaw);
      const base = {
        channel: 'paybill' as const,
        provider: 'statement' as const,
        amount: row.amount,
        externalId: null,
        mpesaReceipt: row.receipt,
        payerMasked: row.payerMasked,
        accountRef: row.accountRaw,
        guardianId: null,
        requestId: null,
        importId,
        receivedAt: row.completedAt,
      };
      const rec = recordPayment(ctx, actor, {
        ...base,
        target: student
          ? { kind: 'students', studentIds: [student.id], creditStudentId: student.id }
          : { kind: 'unidentified' },
      });
      if (rec.replay) {
        outcomes.push({
          line: row.line,
          receipt: row.receipt,
          amount: row.amount,
          account: row.accountRaw,
          outcome: 'duplicate',
          paymentId: rec.paymentId,
          note: 'This receipt is already recorded.',
        });
      } else if (student) {
        outcomes.push({
          line: row.line,
          receipt: row.receipt,
          amount: row.amount,
          account: row.accountRaw,
          outcome: 'applied',
          paymentId: rec.paymentId,
          note: null,
        });
      } else {
        const sugg = suggest(row.accountRaw, candidates).map(compactSuggestion);
        pending.push({
          kind: 'unmatched_account',
          paymentId: rec.paymentId,
          receipt: row.receipt,
          amount: row.amount,
          accountRaw: row.accountRaw,
          detail:
            normaliseAccount(row.accountRaw) === ''
              ? 'No account number was entered.'
              : `No child has the admission number "${row.accountRaw}".`,
          suggestions: sugg,
        });
        outcomes.push({
          line: row.line,
          receipt: row.receipt,
          amount: row.amount,
          account: row.accountRaw,
          outcome: 'exception',
          paymentId: rec.paymentId,
          note: 'No matching admission number.',
        });
      }
    }
    for (const bad of parsed.invalid) {
      pending.push({
        kind: 'invalid_row',
        paymentId: null,
        receipt: bad.receipt,
        amount: null,
        accountRaw: null,
        detail: `Line ${bad.line}: ${bad.reason}`,
        suggestions: [],
      });
      outcomes.push({
        line: bad.line,
        receipt: bad.receipt,
        amount: null,
        account: null,
        outcome: 'invalid',
        paymentId: null,
        note: bad.reason,
      });
    }
    for (const sk of parsed.skipped)
      outcomes.push({
        line: sk.line,
        receipt: null,
        amount: null,
        account: null,
        outcome: 'skipped',
        paymentId: null,
        note: sk.reason,
      });

    const count = (o: RowOutcome) => outcomes.filter((x) => x.outcome === o).length;
    ctx.db.run(
      `INSERT INTO imports (id, filename, sha256, uploaded_by, uploaded_at, rows_total, rows_applied, rows_duplicate, rows_exception, rows_skipped, rows_invalid)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      importId,
      filename,
      sha256Hex(input.text),
      staff.id,
      ctx.clock.now(),
      outcomes.length,
      count('applied'),
      count('duplicate'),
      count('exception'),
      count('skipped'),
      count('invalid'),
    );
    for (const o of outcomes.sort((a, b) => a.line - b.line)) {
      ctx.db.run(
        'INSERT INTO import_rows (import_id, line_no, receipt, amount, account_raw, outcome, payment_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        importId,
        o.line,
        o.receipt,
        o.amount,
        o.account,
        o.outcome,
        o.paymentId,
        o.note,
      );
    }
    for (const e of pending) {
      // A bad row met again (same receipt, still open) is not raised twice.
      if (
        e.kind === 'invalid_row' &&
        e.receipt &&
        ctx.db.one(
          `SELECT 1 FROM exceptions WHERE kind = 'invalid_row' AND receipt = ? AND status = 'open'`,
          e.receipt,
        )
      )
        continue;
      ctx.db.run(
        `INSERT INTO exceptions (kind, payment_id, import_id, receipt, amount, account_raw, detail, suggestions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        e.kind,
        e.paymentId,
        importId,
        e.receipt,
        e.amount,
        e.accountRaw,
        e.detail,
        JSON.stringify(e.suggestions),
        ctx.clock.now(),
      );
    }
    const summary: ImportSummary = {
      importId,
      rows: outcomes.length,
      applied: count('applied'),
      duplicate: count('duplicate'),
      exception: count('exception'),
      skipped: count('skipped'),
      invalid: count('invalid'),
    };
    audit(ctx, actor, 'import.done', 'import', importId, { ...summary });
    return summary;
  });
}

export interface ExceptionView {
  id: number;
  kind: string;
  status: string;
  receipt: string | null;
  amount: number | null;
  accountRaw: string | null;
  detail: string;
  createdAt: number;
  note: string | null;
  paymentId: number | null;
  requestId: number | null;
  suggestions: {
    studentId: number;
    admission: string;
    firstName: string;
    className: string;
    distance: number;
    reason: string;
    ambiguous: boolean;
  }[];
}

export function listExceptions(ctx: Ctx, actor: Actor, status: 'open' | 'all' = 'open'): ExceptionView[] {
  requireStaff(actor, ['bursar', 'approver', 'viewer']);
  const rows = ctx.db.all<{
    id: number;
    kind: string;
    status: string;
    receipt: string | null;
    amount: number | null;
    account_raw: string | null;
    detail: string;
    suggestions: string;
    created_at: number;
    note: string | null;
    payment_id: number | null;
    request_id: number | null;
  }>(
    `SELECT * FROM exceptions ${status === 'open' ? `WHERE status = 'open'` : ''} ORDER BY id DESC LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    receipt: r.receipt,
    amount: r.amount,
    accountRaw: r.account_raw,
    detail: r.detail,
    createdAt: r.created_at,
    note: r.note,
    paymentId: r.payment_id,
    requestId: r.request_id,
    suggestions: (
      JSON.parse(r.suggestions) as {
        studentId: number;
        admission: string;
        distance: number;
        reason: string;
        ambiguous: boolean;
      }[]
    ).flatMap((s) => {
      const st = ctx.db.one<{ first_name: string; anonymised: number; class: string }>(
        'SELECT s.first_name, s.anonymised, c.name AS class FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id = ?',
        s.studentId,
      );
      return st ? [{ ...s, firstName: st.anonymised ? 'Student' : st.first_name, className: st.class }] : [];
    }),
  }));
}

function openException(ctx: Ctx, id: number) {
  const e = ctx.db.one<{ id: number; kind: string; status: string; payment_id: number | null }>(
    'SELECT id, kind, status, payment_id FROM exceptions WHERE id = ?',
    id,
  );
  if (!e) throw new AppError('not_found', 'That item does not exist.');
  if (e.status !== 'open')
    throw new AppError('conflict', `Someone already dealt with this: it is ${e.status}.`);
  return e;
}

const noteOf = (note: unknown, required: boolean): string | null => {
  const t = typeof note === 'string' ? note.trim() : '';
  if (required && (t.length < 5 || t.length > 200))
    throw new AppError('validation', 'Say what you checked, in 5 to 200 characters.', { field: 'note' });
  return t ? t.slice(0, 200) : null;
};

/** A person chooses the child for an unidentified payment. The money was already counted; now it is allocated. */
export function resolveUnmatched(
  ctx: Ctx,
  actor: Actor,
  exceptionId: number,
  studentId: number,
  note?: unknown,
): { receiptNumber: number } {
  const staff = requireStaff(actor, ['bursar']);
  const text = noteOf(note, false);
  return ctx.db.tx(() => {
    const e = openException(ctx, exceptionId);
    if (e.kind !== 'unmatched_account' || e.payment_id === null)
      throw new AppError('validation', 'This item is not a payment waiting for a child.');
    const student = ctx.db.one<{ id: number }>(
      `SELECT id FROM students WHERE id = ? AND status = 'active'`,
      studentId,
    );
    if (!student) throw new AppError('not_found', 'Choose a child who is currently enrolled.');
    const done = allocatePayment(
      ctx,
      actor,
      e.payment_id,
      { kind: 'students', studentIds: [studentId], creditStudentId: studentId },
      true,
    );
    ctx.db.run(
      `UPDATE exceptions SET status = 'resolved', decided_by = ?, decided_at = ?, note = ?, student_id = ? WHERE id = ?`,
      staff.id,
      ctx.clock.now(),
      text,
      studentId,
      exceptionId,
    );
    audit(ctx, actor, 'exception.resolved', 'exception', exceptionId, {
      studentId,
      receipt: done.receiptNumber,
    });
    return { receiptNumber: done.receiptNumber };
  });
}

/** Leaves the money in unidentified receipts on purpose (for example, a payer to be traced), and says why. */
export function parkException(ctx: Ctx, actor: Actor, exceptionId: number, note: unknown): void {
  const staff = requireStaff(actor, ['bursar']);
  const text = noteOf(note, true);
  ctx.db.tx(() => {
    openException(ctx, exceptionId);
    ctx.db.run(
      `UPDATE exceptions SET status = 'parked', decided_by = ?, decided_at = ?, note = ? WHERE id = ?`,
      staff.id,
      ctx.clock.now(),
      text,
      exceptionId,
    );
    audit(ctx, actor, 'exception.parked', 'exception', exceptionId, {});
  });
}

/** Closes an item that holds no money in the books (an unreadable row, a payment the gateway never confirmed). */
export function dismissException(ctx: Ctx, actor: Actor, exceptionId: number, note: unknown): void {
  const staff = requireStaff(actor, ['bursar']);
  const text = noteOf(note, true);
  ctx.db.tx(() => {
    const e = openException(ctx, exceptionId);
    if (e.kind === 'unmatched_account') {
      throw new AppError('validation', 'This payment is already counted. Choose a child for it, or park it.');
    }
    ctx.db.run(
      `UPDATE exceptions SET status = 'dismissed', decided_by = ?, decided_at = ?, note = ? WHERE id = ?`,
      staff.id,
      ctx.clock.now(),
      text,
      exceptionId,
    );
    audit(ctx, actor, 'exception.dismissed', 'exception', exceptionId, {});
  });
}

export function listImports(ctx: Ctx, actor: Actor) {
  requireStaff(actor, ['bursar', 'approver', 'viewer']);
  return ctx.db.all(
    `SELECT i.*, u.display_name AS uploaded_by_name FROM imports i JOIN users u ON u.id = i.uploaded_by ORDER BY i.id DESC LIMIT 50`,
  );
}

export function importRows(ctx: Ctx, actor: Actor, importId: number) {
  requireStaff(actor, ['bursar', 'approver', 'viewer']);
  return ctx.db.all('SELECT * FROM import_rows WHERE import_id = ? ORDER BY line_no', importId);
}
