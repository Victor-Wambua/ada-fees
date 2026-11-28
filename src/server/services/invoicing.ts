import { pour } from '../../domain/allocation.ts';
import { AppError } from '../../shared/errors.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { post } from '../journal.ts';
import { creditAvailable, openLines, openTerm } from '../queries.ts';

export interface InvoiceResult {
  studentsInvoiced: number;
  linesCreated: number;
  amountInvoiced: number;
  creditApplied: number;
  /** Classes with children but no fee structure for this term: nobody in them was invoiced. */
  classesWithoutStructure: string[];
}

/**
 * Moves a child's paid-ahead credit onto what they owe now, oldest first. Each move is its own append-only row and
 * its own journal entry, so a credit never changes an invoice silently.
 */
export function applyCredit(ctx: Ctx, actor: Actor, studentId: number): number {
  const credit = creditAvailable(ctx, studentId);
  if (credit <= 0) return 0;
  const lines = openLines(ctx, [studentId]);
  const { allocations } = pour(credit, lines);
  let used = 0;
  for (const a of allocations) {
    ctx.db.run(
      'INSERT INTO credit_applications (student_id, invoice_line_id, amount, created_at) VALUES (?, ?, ?, ?)',
      studentId,
      a.lineId as number,
      a.amount,
      ctx.clock.now(),
    );
    used += a.amount;
  }
  if (used > 0) {
    post(
      ctx,
      actor,
      {
        kind: 'credit_applied',
        refType: 'student',
        refId: studentId,
        memo: 'Paid-ahead credit applied to fees',
      },
      [
        { account: '2000', debit: used },
        { account: '1100', credit: used },
      ],
    );
    audit(ctx, actor, 'credit.applied', 'student', studentId, { amount: used });
  }
  return used;
}

/**
 * Creates one invoice per active child for the open term, from the fee structure of their class. Running it again
 * only adds what is missing (a new child, a new fee head), so it is safe to repeat. An amount that has changed in
 * the structure since does not rewrite an invoice already issued: a correction is a bursary, waiver or credit.
 */
export function invoiceTerm(ctx: Ctx, actor: Actor, termId: number): InvoiceResult {
  requireStaff(actor, ['bursar']);
  return ctx.db.tx(() => {
    const term = openTerm(ctx);
    if (!term || term.id !== termId) throw new AppError('conflict', 'Only the open term can be invoiced.');
    const students = ctx.db.all<{
      id: number;
      class_id: number;
      boarding: number;
      transport: number;
      class_name: string;
    }>(
      `SELECT s.id, s.class_id, s.boarding, s.transport, c.name AS class_name
       FROM students s JOIN classes c ON c.id = s.class_id WHERE s.status = 'active' ORDER BY s.id`,
    );
    const heads = ctx.db.all<{ class_id: number; fee_head_id: number; amount: number; applies_to: string }>(
      `SELECT fs.class_id, fs.fee_head_id, fs.amount, h.applies_to
       FROM fee_structures fs JOIN fee_heads h ON h.id = fs.fee_head_id WHERE fs.term_id = ? ORDER BY h.priority, h.id`,
      termId,
    );
    const result: InvoiceResult = {
      studentsInvoiced: 0,
      linesCreated: 0,
      amountInvoiced: 0,
      creditApplied: 0,
      classesWithoutStructure: [],
    };
    const missing = new Set<string>();
    for (const s of students) {
      const mine = heads.filter(
        (h) =>
          h.class_id === s.class_id &&
          (h.applies_to === 'all' ||
            (h.applies_to === 'boarding' && s.boarding) ||
            (h.applies_to === 'transport' && s.transport)),
      );
      if (!heads.some((h) => h.class_id === s.class_id)) {
        missing.add(s.class_name);
        continue;
      }
      if (mine.length === 0) continue;
      ctx.db.run(
        'INSERT OR IGNORE INTO invoices (student_id, term_id, created_at) VALUES (?, ?, ?)',
        s.id,
        termId,
        ctx.clock.now(),
      );
      const invoice = ctx.db.one<{ id: number }>(
        'SELECT id FROM invoices WHERE student_id = ? AND term_id = ?',
        s.id,
        termId,
      ) as { id: number };
      let added = 0;
      for (const h of mine) {
        const done = ctx.db.run(
          `INSERT OR IGNORE INTO invoice_lines (invoice_id, student_id, term_id, fee_head_id, kind, amount, origin_term_id, created_at)
           VALUES (?, ?, ?, ?, 'fee', ?, ?, ?)`,
          invoice.id,
          s.id,
          termId,
          h.fee_head_id,
          h.amount,
          termId,
          ctx.clock.now(),
        );
        if (done.changes > 0) {
          added += h.amount;
          result.linesCreated += 1;
        }
      }
      if (added > 0) {
        post(
          ctx,
          actor,
          { kind: 'invoice', refType: 'invoice', refId: invoice.id, memo: `Invoice for ${term.name}` },
          [
            { account: '1100', debit: added },
            { account: '4000', credit: added },
          ],
        );
        result.studentsInvoiced += 1;
        result.amountInvoiced += added;
        result.creditApplied += applyCredit(ctx, actor, s.id);
      }
    }
    result.classesWithoutStructure = [...missing].sort();
    audit(ctx, actor, 'term.invoiced', 'term', termId, { ...result });
    return result;
  });
}
