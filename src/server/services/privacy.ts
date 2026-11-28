import { AppError } from '../../shared/errors.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { requireStudent } from '../queries.ts';
import { ledgerFor } from './reports.ts';

/** A child who has left: guardians can no longer open their balance, and they stop being invoiced. */
export function markStudentLeft(ctx: Ctx, actor: Actor, studentId: number): void {
  requireStaff(actor, ['bursar']);
  ctx.db.tx(() => {
    const s = requireStudent(ctx, studentId);
    if (s.status === 'left') return;
    ctx.db.run(`UPDATE students SET status = 'left' WHERE id = ?`, studentId);
    audit(ctx, actor, 'student.left', 'student', studentId, {});
  });
}

/** Everything the app holds about one child, as JSON, for a guardian's request or the school's own records. */
export function exportStudentData(ctx: Ctx, actor: Actor, studentId: number) {
  requireStaff(actor, ['approver']);
  const s = requireStudent(ctx, studentId);
  const guardians = ctx.db.all<{ id: number; name: string; phone_masked: string; erased: number }>(
    `SELECT g.id, g.name, g.phone_masked, g.erased FROM guardians g JOIN guardian_students gs ON gs.guardian_id = g.id WHERE gs.student_id = ?`,
    studentId,
  );
  audit(ctx, actor, 'student.exported', 'student', studentId, {});
  return {
    exportedFor: s.admission_no,
    student: {
      admission: s.admission_no,
      firstName: s.first_name,
      lastName: s.last_name,
      status: s.status,
      boarding: s.boarding === 1,
      transport: s.transport === 1,
    },
    guardians: guardians.map((g) => ({ name: g.name, phoneMasked: g.phone_masked, erased: g.erased === 1 })),
    ledger: ledgerFor(ctx, s),
    note: 'Phone numbers are never held in full: only a keyed hash and this masked copy.',
  };
}

/**
 * Removes a guardian's name and phone hash and masked number, and ends their sessions. Financial records stay, because
 * the school must keep them; a masked number already written to an immutable payment row stays with them (a decision to
 * take with the school's data-protection lead, see docs/PRODUCT.md).
 */
export function eraseGuardian(ctx: Ctx, actor: Actor, guardianId: number): void {
  requireStaff(actor, ['approver']);
  ctx.db.tx(() => {
    if (!ctx.db.one('SELECT 1 FROM guardians WHERE id = ?', guardianId))
      throw new AppError('not_found', 'That guardian does not exist.');
    ctx.db.run(
      `UPDATE guardians SET name = 'Erased', phone_hash = 'erased', phone_masked = 'erased', erased = 1 WHERE id = ?`,
      guardianId,
    );
    ctx.db.run(`UPDATE payment_requests SET phone_masked = 'erased' WHERE guardian_id = ?`, guardianId);
    ctx.db.run('DELETE FROM sessions WHERE guardian_id = ?', guardianId);
    audit(ctx, actor, 'guardian.erased', 'guardian', guardianId, {});
  });
}

/** Replaces a former child's name with their admission number. Only for a child who has left. */
export function anonymiseStudent(ctx: Ctx, actor: Actor, studentId: number): void {
  requireStaff(actor, ['approver']);
  ctx.db.tx(() => {
    const s = requireStudent(ctx, studentId);
    if (s.status !== 'left') throw new AppError('conflict', 'Only a child who has left can be anonymised.');
    ctx.db.run(
      `UPDATE students SET first_name = 'Student', last_name = admission_no, anonymised = 1 WHERE id = ?`,
      studentId,
    );
    audit(ctx, actor, 'student.anonymised', 'student', studentId, {});
  });
}
