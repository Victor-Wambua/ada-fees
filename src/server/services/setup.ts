import { normaliseAccount } from '../../domain/fuzzy.ts';
import { AppError } from '../../shared/errors.ts';
import { assertKes, maskPhone, normalisePhone } from '../../shared/money.ts';
import { startOfNairobiDate } from '../../shared/time.ts';
import { audit } from '../audit.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { phoneHash } from './auth.ts';

const STAFF_WRITE = ['bursar'] as const;
const text = (v: unknown, label: string, field: string, max = 60): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) {
    throw new AppError('validation', `Enter ${label} (up to ${max} characters).`, { field });
  }
  return v.trim();
};
const date = (v: unknown, field: string): string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    throw new AppError('validation', 'Enter a date as year-month-day, for example 2026-05-04.', { field });
  }
  try {
    startOfNairobiDate(v);
  } catch {
    throw new AppError('validation', 'That is not a real date.', { field });
  }
  return v;
};
const flag = (v: unknown): number => (v === true || v === 1 ? 1 : 0);

export function addTerm(
  ctx: Ctx,
  actor: Actor,
  input: { name: unknown; startsOn: unknown; endsOn: unknown },
): number {
  requireStaff(actor, STAFF_WRITE);
  const name = text(input.name, 'a term name', 'name');
  const startsOn = date(input.startsOn, 'startsOn');
  const endsOn = date(input.endsOn, 'endsOn');
  if (startsOn >= endsOn)
    throw new AppError('validation', 'The term must end after it starts.', { field: 'endsOn' });
  return ctx.db.tx(() => {
    const seq = ctx.db.one<{ n: number }>('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM terms')?.n ?? 1;
    const last = ctx.db.one<{ ends_on: string }>('SELECT ends_on FROM terms ORDER BY seq DESC LIMIT 1');
    if (last && startsOn <= last.ends_on) {
      throw new AppError('validation', 'A new term must start after the previous one ends.', {
        field: 'startsOn',
      });
    }
    const hasOpen = ctx.db.one("SELECT 1 FROM terms WHERE status = 'open'");
    let id: number;
    try {
      id = ctx.db.run(
        'INSERT INTO terms (seq, name, starts_on, ends_on, status) VALUES (?, ?, ?, ?, ?)',
        seq,
        name,
        startsOn,
        endsOn,
        hasOpen ? 'upcoming' : 'open',
      ).lastId;
    } catch {
      throw new AppError('conflict', 'A term with that name already exists.', { field: 'name' });
    }
    audit(ctx, actor, 'term.added', 'term', id, { name });
    return id;
  });
}

export function addClass(ctx: Ctx, actor: Actor, input: { name: unknown; level: unknown }): number {
  requireStaff(actor, STAFF_WRITE);
  const name = text(input.name, 'a class name', 'name', 30);
  const level = Number(input.level);
  if (!Number.isInteger(level) || level < 1 || level > 20)
    throw new AppError('validation', 'Level is a number from 1 to 20.', { field: 'level' });
  try {
    const id = ctx.db.run('INSERT INTO classes (name, level) VALUES (?, ?)', name, level).lastId;
    audit(ctx, actor, 'class.added', 'class', id, { name });
    return id;
  } catch {
    throw new AppError('conflict', 'A class with that name already exists.', { field: 'name' });
  }
}

export function addFeeHead(
  ctx: Ctx,
  actor: Actor,
  input: { code: unknown; name: unknown; priority: unknown; appliesTo: unknown },
): number {
  requireStaff(actor, STAFF_WRITE);
  const code = text(input.code, 'a short code', 'code', 12).toUpperCase();
  if (!/^[A-Z0-9_]+$/.test(code))
    throw new AppError('validation', 'Use letters, digits and underscores in the code.', { field: 'code' });
  const name = text(input.name, 'a fee head name', 'name', 40);
  const priority = Number(input.priority);
  if (!Number.isInteger(priority) || priority < 1 || priority > 99)
    throw new AppError('validation', 'Priority is a number from 1 to 99. Lower is paid first.', {
      field: 'priority',
    });
  if (input.appliesTo !== 'all' && input.appliesTo !== 'boarding' && input.appliesTo !== 'transport') {
    throw new AppError('validation', 'Choose who this applies to.', { field: 'appliesTo' });
  }
  try {
    const id = ctx.db.run(
      'INSERT INTO fee_heads (code, name, priority, applies_to) VALUES (?, ?, ?, ?)',
      code,
      name,
      priority,
      input.appliesTo,
    ).lastId;
    audit(ctx, actor, 'feehead.added', 'fee_head', id, { code, priority });
    return id;
  } catch {
    throw new AppError('conflict', 'A fee head with that code already exists.', { field: 'code' });
  }
}

/** Changes the order fee heads are paid in. Affects future payments only; nothing already allocated moves. */
export function setHeadPriority(ctx: Ctx, actor: Actor, headId: number, priority: unknown): void {
  requireStaff(actor, STAFF_WRITE);
  const p = Number(priority);
  if (!Number.isInteger(p) || p < 1 || p > 99)
    throw new AppError('validation', 'Priority is a number from 1 to 99. Lower is paid first.', {
      field: 'priority',
    });
  const changed = ctx.db.run(
    'UPDATE fee_heads SET priority = ? WHERE id = ? AND system = 0',
    p,
    headId,
  ).changes;
  if (changed === 0) throw new AppError('not_found', 'That fee head cannot be changed.');
  audit(ctx, actor, 'feehead.priority', 'fee_head', headId, { priority: p });
}

export function setFee(
  ctx: Ctx,
  actor: Actor,
  input: { termId: number; classId: number; feeHeadId: number; amount: unknown },
): void {
  requireStaff(actor, STAFF_WRITE);
  const amount = assertKes(input.amount, 'amount');
  ctx.db.tx(() => {
    const term = ctx.db.one<{ status: string }>('SELECT status FROM terms WHERE id = ?', input.termId);
    if (!term) throw new AppError('not_found', 'That term does not exist.');
    if (term.status === 'closed') throw new AppError('term_closed', 'This term is closed.');
    const head = ctx.db.one<{ system: number }>('SELECT system FROM fee_heads WHERE id = ?', input.feeHeadId);
    if (!head || head.system) throw new AppError('not_found', 'That fee head cannot be priced.');
    if (!ctx.db.one('SELECT 1 FROM classes WHERE id = ?', input.classId))
      throw new AppError('not_found', 'That class does not exist.');
    ctx.db.run(
      `INSERT INTO fee_structures (term_id, class_id, fee_head_id, amount) VALUES (?, ?, ?, ?)
       ON CONFLICT (term_id, class_id, fee_head_id) DO UPDATE SET amount = excluded.amount`,
      input.termId,
      input.classId,
      input.feeHeadId,
      amount,
    );
    audit(ctx, actor, 'fee.set', 'fee_structure', null, { ...input, amount });
  });
}

export interface StudentInput {
  admission: unknown;
  firstName: unknown;
  lastName: unknown;
  classId: number;
  boarding?: unknown;
  transport?: unknown;
}

export function addStudent(ctx: Ctx, actor: Actor, input: StudentInput): number {
  requireStaff(actor, STAFF_WRITE);
  const admission = normaliseAccount(text(input.admission, 'an admission number', 'admission', 20));
  if (admission.length < 2)
    throw new AppError('validation', 'An admission number needs at least 2 letters or digits.', {
      field: 'admission',
    });
  const first = text(input.firstName, 'a first name', 'firstName', 40);
  const last = text(input.lastName, 'a last name', 'lastName', 40);
  if (!ctx.db.one('SELECT 1 FROM classes WHERE id = ?', input.classId))
    throw new AppError('not_found', 'That class does not exist.', {});
  try {
    const id = ctx.db.run(
      'INSERT INTO students (admission_no, first_name, last_name, class_id, boarding, transport) VALUES (?, ?, ?, ?, ?, ?)',
      admission,
      first,
      last,
      input.classId,
      flag(input.boarding),
      flag(input.transport),
    ).lastId;
    audit(ctx, actor, 'student.added', 'student', id, { admission });
    return id;
  } catch {
    throw new AppError('conflict', 'That admission number is already in use.', { field: 'admission' });
  }
}

/**
 * Adds a guardian and links them to children. The phone number is stored as a keyed hash and a masked copy: the app
 * never needs the number back, because a guardian types it again when they want a prompt.
 */
export function addGuardian(
  ctx: Ctx,
  actor: Actor,
  input: { name: unknown; phone: unknown; studentIds: number[] },
): number {
  requireStaff(actor, STAFF_WRITE);
  const name = text(input.name, "the guardian's name", 'name', 60);
  const phone = typeof input.phone === 'string' ? normalisePhone(input.phone) : null;
  if (!phone)
    throw new AppError('validation', 'Enter a Kenyan mobile number, for example 0712 000 111.', {
      field: 'phone',
    });
  if (input.studentIds.length === 0)
    throw new AppError('validation', 'Link at least one child.', { field: 'studentIds' });
  return ctx.db.tx(() => {
    for (const sid of input.studentIds) {
      if (!ctx.db.one('SELECT 1 FROM students WHERE id = ?', sid))
        throw new AppError('not_found', 'One of the children does not exist.');
    }
    const id = ctx.db.run(
      'INSERT INTO guardians (name, phone_hash, phone_masked) VALUES (?, ?, ?)',
      name,
      phoneHash(ctx, phone),
      maskPhone(phone),
    ).lastId;
    for (const sid of input.studentIds)
      ctx.db.run('INSERT INTO guardian_students (guardian_id, student_id) VALUES (?, ?)', id, sid);
    audit(ctx, actor, 'guardian.added', 'guardian', id, { children: input.studentIds.length });
    return id;
  });
}
