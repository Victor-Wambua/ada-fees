import type { OpenLine } from '../domain/allocation.ts';
import { normaliseAccount } from '../domain/fuzzy.ts';
import { AppError } from '../shared/errors.ts';
import type { Ctx } from './context.ts';

export interface TermRow {
  id: number;
  seq: number;
  name: string;
  starts_on: string;
  ends_on: string;
  status: 'upcoming' | 'open' | 'closed';
}

export interface StudentRow {
  id: number;
  admission_no: string;
  first_name: string;
  last_name: string;
  class_id: number;
  boarding: number;
  transport: number;
  status: 'active' | 'left';
  anonymised: number;
}

export function openTerm(ctx: Ctx): TermRow | undefined {
  return ctx.db.one<TermRow>(`SELECT * FROM terms WHERE status = 'open'`);
}

export function requireTerm(ctx: Ctx, id: number): TermRow {
  const t = ctx.db.one<TermRow>('SELECT * FROM terms WHERE id = ?', id);
  if (!t) throw new AppError('not_found', 'That term does not exist.');
  return t;
}

export function requireStudent(ctx: Ctx, id: number): StudentRow {
  const s = ctx.db.one<StudentRow>('SELECT * FROM students WHERE id = ?', id);
  if (!s) throw new AppError('not_found', 'That student does not exist.');
  return s;
}

/** Admission numbers are stored normalised (upper case, letters and digits), so a match is plain equality. */
export function studentByAdmission(ctx: Ctx, raw: string): StudentRow | undefined {
  const n = normaliseAccount(raw);
  if (n === '') return undefined;
  return ctx.db.one<StudentRow>(`SELECT * FROM students WHERE admission_no = ? AND status = 'active'`, n);
}

export const BALANCE_SQL = '(b.invoiced - b.allocated - b.credit_applied - b.waived - b.carried)';

/** The lines of the open term (carried arrears included) that still owe money, for the given children. */
export function openLines(ctx: Ctx, studentIds: readonly number[]): OpenLine[] {
  if (studentIds.length === 0) return [];
  const marks = studentIds.map(() => '?').join(',');
  return ctx.db.all<OpenLine>(
    `SELECT b.line_id AS lineId, b.student_id AS studentId, ot.starts_on AS originTermStart,
            h.priority AS headPriority, ${BALANCE_SQL} AS balance
     FROM line_balances b
     JOIN terms t ON t.id = b.term_id AND t.status = 'open'
     JOIN terms ot ON ot.id = b.origin_term_id
     JOIN fee_heads h ON h.id = b.fee_head_id
     WHERE b.student_id IN (${marks}) AND ${BALANCE_SQL} > 0`,
    ...studentIds,
  );
}

export function creditAvailable(ctx: Ctx, studentId: number): number {
  return (
    ctx.db.one<{ available: number }>('SELECT available FROM credit_pool WHERE student_id = ?', studentId)
      ?.available ?? 0
  );
}

/** Total still owed by one child across the open term's lines. */
export function owedNow(ctx: Ctx, studentId: number): number {
  return openLines(ctx, [studentId]).reduce((a, l) => a + l.balance, 0);
}

export const displayName = (s: Pick<StudentRow, 'first_name' | 'last_name' | 'anonymised'>): string =>
  s.anonymised ? 'Student' : `${s.first_name} ${s.last_name}`;
