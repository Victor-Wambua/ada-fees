import { AppError } from '../../shared/errors.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { BALANCE_SQL, requireTerm } from '../queries.ts';
import { applyCredit } from './invoicing.ts';

export interface ClassTotals {
  className: string;
  students: number;
  /** This term's own fees. */
  invoiced: number;
  /** Arrears brought into this term from earlier ones. */
  broughtForward: number;
  /** Paid in this term, by payment or by paid-ahead credit, against any line. */
  paid: number;
  waived: number;
  /** Still owed at close, to be carried to the next term. */
  carriedForward: number;
}

export interface ClosingSummary {
  termId: number;
  termName: string;
  nextTermName: string;
  closedAt: number;
  studentsCarried: number;
  creditHeld: number;
  openExceptions: number;
  totals: Omit<ClassTotals, 'className' | 'students'>;
  byClass: ClassTotals[];
}

function summarise(ctx: Ctx, termId: number): { totals: ClosingSummary['totals']; byClass: ClassTotals[] } {
  const byClass = ctx.db
    .all<{
      class_name: string;
      students: number;
      invoiced: number;
      bf: number;
      paid: number;
      waived: number;
      balance: number;
    }>(
      `SELECT c.name AS class_name, COUNT(DISTINCT b.student_id) AS students,
              SUM(CASE WHEN b.kind = 'fee' THEN b.invoiced ELSE 0 END) AS invoiced,
              SUM(CASE WHEN b.kind = 'arrears_bf' THEN b.invoiced ELSE 0 END) AS bf,
              SUM(b.allocated + b.credit_applied) AS paid, SUM(b.waived) AS waived, SUM(${BALANCE_SQL}) AS balance
       FROM line_balances b JOIN students s ON s.id = b.student_id JOIN classes c ON c.id = s.class_id
       WHERE b.term_id = ? GROUP BY c.id ORDER BY c.level`,
      termId,
    )
    .map((r) => ({
      className: r.class_name,
      students: r.students,
      invoiced: r.invoiced,
      broughtForward: r.bf,
      paid: r.paid,
      waived: r.waived,
      carriedForward: r.balance,
    }));
  const sum = (k: 'invoiced' | 'broughtForward' | 'paid' | 'waived' | 'carriedForward') =>
    byClass.reduce((a, r) => a + r[k], 0);
  return {
    totals: {
      invoiced: sum('invoiced'),
      broughtForward: sum('broughtForward'),
      paid: sum('paid'),
      waived: sum('waived'),
      carriedForward: sum('carriedForward'),
    },
    byClass,
  };
}

/**
 * Closes the open term. An approver does it, because it freezes every invoice in the term.
 *
 * In one transaction: work out the closing summary; for each child who still owes, create a carried-forward arrears
 * line in the next term and record the carry on each old line (so the old balance is zero); apply any credit the child
 * holds to that new line; close this term (a trigger now refuses every write to it) and open the next. A payment
 * confirmed after this lands on the carried arrears, never on the frozen invoice.
 */
export function closeTerm(ctx: Ctx, actor: Actor, termId: number): ClosingSummary {
  const staff = requireStaff(actor, ['approver']);
  return ctx.db.tx(() => {
    const term = requireTerm(ctx, termId);
    if (term.status !== 'open') throw new AppError('conflict', 'Only the open term can be closed.');
    const next = ctx.db.one<{ id: number; name: string }>(
      `SELECT id, name FROM terms WHERE seq > ? ORDER BY seq LIMIT 1`,
      term.seq,
    );
    if (!next)
      throw new AppError(
        'conflict',
        'Add the next term before closing this one, so there is somewhere to carry arrears to.',
      );

    const base = summarise(ctx, termId);
    const owing = ctx.db.all<{ student_id: number }>(
      `SELECT DISTINCT b.student_id FROM line_balances b WHERE b.term_id = ? AND ${BALANCE_SQL} > 0 ORDER BY b.student_id`,
      termId,
    );
    const arrearsHead = ctx.db.one<{ id: number }>(`SELECT id FROM fee_heads WHERE code = 'ARREARS'`) as {
      id: number;
    };
    const now = ctx.clock.now();
    for (const { student_id } of owing) {
      const lines = ctx.db.all<{ line_id: number; balance: number; origin_start: string; origin_id: number }>(
        `SELECT b.line_id, ${BALANCE_SQL} AS balance, ot.starts_on AS origin_start, b.origin_term_id AS origin_id
         FROM line_balances b JOIN terms ot ON ot.id = b.origin_term_id
         WHERE b.term_id = ? AND b.student_id = ? AND ${BALANCE_SQL} > 0 ORDER BY b.line_id`,
        termId,
        student_id,
      );
      const total = lines.reduce((a, l) => a + l.balance, 0);
      const origin = [...lines].sort((a, b) =>
        a.origin_start < b.origin_start ? -1 : 1,
      )[0] as (typeof lines)[number];
      ctx.db.run(
        'INSERT OR IGNORE INTO invoices (student_id, term_id, created_at) VALUES (?, ?, ?)',
        student_id,
        next.id,
        now,
      );
      const invoice = ctx.db.one<{ id: number }>(
        'SELECT id FROM invoices WHERE student_id = ? AND term_id = ?',
        student_id,
        next.id,
      ) as { id: number };
      const to = ctx.db.run(
        `INSERT INTO invoice_lines (invoice_id, student_id, term_id, fee_head_id, kind, amount, origin_term_id, created_at)
         VALUES (?, ?, ?, ?, 'arrears_bf', ?, ?, ?)`,
        invoice.id,
        student_id,
        next.id,
        arrearsHead.id,
        total,
        origin.origin_id,
        now,
      ).lastId;
      for (const l of lines) {
        ctx.db.run(
          'INSERT INTO carry_forwards (closing_term_id, student_id, from_line_id, to_line_id, amount, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          termId,
          student_id,
          l.line_id,
          to,
          l.balance,
          now,
        );
      }
    }
    ctx.db.run(`UPDATE terms SET status = 'closed' WHERE id = ?`, termId);
    ctx.db.run(`UPDATE terms SET status = 'open' WHERE id = ?`, next.id);
    for (const { student_id } of owing) applyCredit(ctx, actor, student_id);

    const creditHeld =
      ctx.db.one<{ n: number }>('SELECT COALESCE(SUM(available), 0) AS n FROM credit_pool')?.n ?? 0;
    const openExceptions =
      ctx.db.one<{ n: number }>(`SELECT COUNT(*) AS n FROM exceptions WHERE status = 'open'`)?.n ?? 0;
    const summary: ClosingSummary = {
      termId,
      termName: term.name,
      closedAt: now,
      totals: base.totals,
      byClass: base.byClass,
      studentsCarried: owing.length,
      creditHeld,
      openExceptions,
      nextTermName: next.name,
    };
    ctx.db.run(
      'INSERT INTO term_closures (term_id, closed_at, closed_by, summary) VALUES (?, ?, ?, ?)',
      termId,
      now,
      staff.id,
      JSON.stringify(summary),
    );
    audit(ctx, actor, 'term.closed', 'term', termId, {
      carriedForward: summary.totals.carriedForward,
      students: owing.length,
    });
    return summary;
  });
}

export function closingSummary(ctx: Ctx, actor: Actor, termId: number): ClosingSummary {
  requireStaff(actor, ['bursar', 'approver', 'viewer']);
  const row = ctx.db.one<{ summary: string }>('SELECT summary FROM term_closures WHERE term_id = ?', termId);
  if (!row) throw new AppError('not_found', 'That term has not been closed.');
  return JSON.parse(row.summary) as ClosingSummary;
}
