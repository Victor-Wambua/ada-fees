import { nairobiDate, startOfNairobiDay, startOfNairobiWeek } from '../../shared/time.ts';
import { AppError } from '../../shared/errors.ts';
import { formatKes } from '../../shared/money.ts';
import { requireStaff, type Actor, type Ctx } from '../context.ts';
import { verifyLedger, ledgerIsSound, type LedgerReport } from '../journal.ts';
import {
  BALANCE_SQL,
  creditAvailable,
  displayName,
  openTerm,
  requireStudent,
  requireTerm,
  type StudentRow,
  type TermRow,
} from '../queries.ts';
import type { ReceiptSnapshot } from './payments.ts';

const READ = ['bursar', 'approver', 'viewer'] as const;

export interface Dashboard {
  term: { id: number; name: string; startsOn: string; endsOn: string } | null;
  asOf: string;
  collected: { today: number; week: number; term: number };
  invoiced: number;
  outstanding: number;
  creditHeld: number;
  unidentified: number;
  byClass: {
    classId: number;
    className: string;
    students: number;
    invoiced: number;
    paid: number;
    waived: number;
    outstanding: number;
  }[];
  topArrears: { studentId: number; admission: string; firstName: string; className: string; owed: number }[];
  channels: { channel: string; count: number; amount: number }[];
  exceptionsOpen: number;
  waiversPending: number;
  ledger: { sound: boolean; report: LedgerReport };
}

/** Money received in a window, counting a void as money that never arrived. */
function received(ctx: Ctx, from: number, to: number): number {
  return (
    ctx.db.one<{ n: number }>(
      `SELECT COALESCE(SUM(p.amount), 0) AS n FROM payments p
       WHERE p.received_at >= ? AND p.received_at < ?
         AND NOT EXISTS (SELECT 1 FROM receipts r JOIN receipt_voids v ON v.receipt_id = r.id WHERE r.payment_id = p.id)`,
      from,
      to,
    )?.n ?? 0
  );
}

export function dashboard(ctx: Ctx, actor: Actor): Dashboard {
  requireStaff(actor, READ);
  const now = ctx.clock.now();
  const dayStart = startOfNairobiDay(now);
  const term = openTerm(ctx);
  const termId = term?.id ?? -1;
  const t = ctx.db.one<{ invoiced: number; paid: number }>(
    `SELECT COALESCE(SUM(invoiced), 0) AS invoiced, COALESCE(SUM(allocated + credit_applied), 0) AS paid FROM line_balances WHERE term_id = ?`,
    termId,
  ) as { invoiced: number; paid: number };
  const outstanding =
    ctx.db.one<{ n: number }>(
      `SELECT COALESCE(SUM(${BALANCE_SQL}), 0) AS n FROM line_balances b WHERE b.term_id = ?`,
      termId,
    )?.n ?? 0;
  const byClass = ctx.db.all<{
    class_id: number;
    class_name: string;
    students: number;
    invoiced: number;
    paid: number;
    waived: number;
    owed: number;
  }>(
    `SELECT c.id AS class_id, c.name AS class_name, COUNT(DISTINCT b.student_id) AS students, SUM(b.invoiced) AS invoiced,
            SUM(b.allocated + b.credit_applied) AS paid, SUM(b.waived) AS waived, SUM(${BALANCE_SQL}) AS owed
     FROM line_balances b JOIN students s ON s.id = b.student_id JOIN classes c ON c.id = s.class_id
     WHERE b.term_id = ? GROUP BY c.id ORDER BY c.level`,
    termId,
  );
  const top = ctx.db.all<{
    id: number;
    admission_no: string;
    first_name: string;
    anonymised: number;
    class_name: string;
    owed: number;
  }>(
    `SELECT s.id, s.admission_no, s.first_name, s.anonymised, c.name AS class_name, SUM(${BALANCE_SQL}) AS owed
     FROM line_balances b JOIN students s ON s.id = b.student_id JOIN classes c ON c.id = s.class_id
     WHERE b.term_id = ? GROUP BY s.id HAVING owed > 0 ORDER BY owed DESC, s.admission_no LIMIT 5`,
    termId,
  );
  const channels = ctx.db.all<{ channel: string; count: number; amount: number }>(
    `SELECT p.channel, COUNT(*) AS count, SUM(p.amount) AS amount FROM payments p
     WHERE NOT EXISTS (SELECT 1 FROM receipts r JOIN receipt_voids v ON v.receipt_id = r.id WHERE r.payment_id = p.id)
     GROUP BY p.channel ORDER BY p.channel`,
  );
  const report = verifyLedger(ctx);
  const count = (sql: string) => ctx.db.one<{ n: number }>(sql)?.n ?? 0;
  return {
    term: term ? { id: term.id, name: term.name, startsOn: term.starts_on, endsOn: term.ends_on } : null,
    asOf: nairobiDate(now),
    collected: {
      today: received(ctx, dayStart, dayStart + 86_400_000),
      week: received(ctx, startOfNairobiWeek(now), now + 1),
      term: t.paid,
    },
    invoiced: t.invoiced,
    outstanding,
    creditHeld: ctx.db.one<{ n: number }>('SELECT COALESCE(SUM(available), 0) AS n FROM credit_pool')?.n ?? 0,
    unidentified: report.accounts.find((a) => a.code === '2100')?.balance ?? 0,
    byClass: byClass.map((r) => ({
      classId: r.class_id,
      className: r.class_name,
      students: r.students,
      invoiced: r.invoiced,
      paid: r.paid,
      waived: r.waived,
      outstanding: r.owed,
    })),
    topArrears: top.map((r) => ({
      studentId: r.id,
      admission: r.admission_no,
      firstName: r.anonymised ? 'Student' : r.first_name,
      className: r.class_name,
      owed: r.owed,
    })),
    channels,
    exceptionsOpen: count(`SELECT COUNT(*) AS n FROM exceptions WHERE status = 'open'`),
    waiversPending: count(`SELECT COUNT(*) AS n FROM waivers WHERE status = 'requested'`),
    ledger: { sound: ledgerIsSound(report), report },
  };
}

/** The two numbers the menu shows next to "To check" and "Bursaries". Cheap: no ledger check. */
export function counts(ctx: Ctx, actor: Actor): { exceptionsOpen: number; waiversPending: number } {
  requireStaff(actor, READ);
  const n = (sql: string) => ctx.db.one<{ n: number }>(sql)?.n ?? 0;
  return {
    exceptionsOpen: n(`SELECT COUNT(*) AS n FROM exceptions WHERE status = 'open'`),
    waiversPending: n(`SELECT COUNT(*) AS n FROM waivers WHERE status = 'requested'`),
  };
}

export interface LineView {
  lineId: number;
  termId: number;
  term: string;
  termStatus: string;
  head: string;
  kind: string;
  invoiced: number;
  paid: number;
  waived: number;
  carried: number;
  balance: number;
}

export interface StudentLedger {
  school: { name: string; paybill: string };
  student: {
    id: number;
    admission: string;
    name: string;
    firstName: string;
    className: string;
    boarding: boolean;
    transport: boolean;
    status: string;
    anonymised: boolean;
  };
  lines: LineView[];
  credit: number;
  owed: number;
  receipts: {
    number: number;
    issuedAt: number;
    amount: number;
    toThisChild: number;
    voided: boolean;
    channel: string;
  }[];
  waivers: {
    id: number;
    kind: string;
    amount: number;
    status: string;
    reason: string;
    head: string;
    term: string;
    requester: string;
    decider: string | null;
    decidedAt: number | null;
    requestedAt: number;
  }[];
}

export function studentLedger(ctx: Ctx, actor: Actor, studentId: number): StudentLedger {
  requireStaff(actor, READ);
  return ledgerFor(ctx, requireStudent(ctx, studentId));
}

/** Used for staff and, with a guardian's own children only, for the parent view. */
export function ledgerFor(ctx: Ctx, s: StudentRow): StudentLedger {
  const cls = ctx.db.one<{ name: string }>('SELECT name FROM classes WHERE id = ?', s.class_id)?.name ?? '';
  const lines = ctx.db
    .all<{
      line_id: number;
      term_id: number;
      term: string;
      term_status: string;
      head: string;
      kind: string;
      invoiced: number;
      allocated: number;
      credit_applied: number;
      waived: number;
      carried: number;
    }>(
      `SELECT b.line_id, b.term_id, t.name AS term, t.status AS term_status, h.name AS head, b.kind, b.invoiced, b.allocated,
              b.credit_applied, b.waived, b.carried
       FROM line_balances b JOIN terms t ON t.id = b.term_id JOIN fee_heads h ON h.id = b.fee_head_id
       WHERE b.student_id = ? ORDER BY t.seq, h.priority, b.line_id`,
      s.id,
    )
    .map((r) => ({
      lineId: r.line_id,
      termId: r.term_id,
      term: r.term,
      termStatus: r.term_status,
      head: r.head,
      kind: r.kind,
      invoiced: r.invoiced,
      paid: r.allocated + r.credit_applied,
      waived: r.waived,
      carried: r.carried,
      balance: r.invoiced - r.allocated - r.credit_applied - r.waived - r.carried,
    }));
  const receipts = ctx.db
    .all<{
      number: number;
      issued_at: number;
      amount: number;
      mine: number;
      channel: string;
      voided: number;
    }>(
      `SELECT r.number, r.issued_at, p.amount, p.channel,
              (SELECT COALESCE(SUM(a.amount), 0) FROM allocations a WHERE a.payment_id = p.id AND a.student_id = ? AND a.reverses_id IS NULL) AS mine,
              EXISTS (SELECT 1 FROM receipt_voids v WHERE v.receipt_id = r.id) AS voided
       FROM receipts r JOIN payments p ON p.id = r.payment_id
       WHERE EXISTS (SELECT 1 FROM allocations a WHERE a.payment_id = p.id AND a.student_id = ?)
       ORDER BY r.number DESC`,
      s.id,
      s.id,
    )
    .map((r) => ({
      number: r.number,
      issuedAt: r.issued_at,
      amount: r.amount,
      toThisChild: r.mine,
      voided: r.voided === 1,
      channel: r.channel,
    }));
  const waivers = ctx.db
    .all<{
      id: number;
      kind: string;
      amount: number;
      status: string;
      reason: string;
      head: string;
      term: string;
      requester: string;
      decider: string | null;
      decided_at: number | null;
      requested_at: number;
    }>(
      `SELECT w.id, w.kind, w.amount, w.status, w.reason, h.name AS head, t.name AS term, ru.display_name AS requester,
              du.display_name AS decider, w.decided_at, w.requested_at
       FROM waivers w JOIN invoice_lines l ON l.id = w.invoice_line_id JOIN fee_heads h ON h.id = l.fee_head_id
       JOIN terms t ON t.id = l.term_id JOIN users ru ON ru.id = w.requested_by LEFT JOIN users du ON du.id = w.decided_by
       WHERE w.student_id = ? ORDER BY w.id DESC`,
      s.id,
    )
    .map((w) => ({
      id: w.id,
      kind: w.kind,
      amount: w.amount,
      status: w.status,
      reason: w.reason,
      head: w.head,
      term: w.term,
      requester: w.requester,
      decider: w.decider,
      decidedAt: w.decided_at,
      requestedAt: w.requested_at,
    }));
  const open = openTerm(ctx);
  const school = ctx.db.one<{ name: string; paybill: string }>(
    'SELECT name, paybill FROM school WHERE id = 1',
  ) ?? { name: 'School', paybill: '' };
  return {
    school,
    student: {
      id: s.id,
      admission: s.admission_no,
      name: displayName(s),
      firstName: s.anonymised ? 'Student' : s.first_name,
      className: cls,
      boarding: s.boarding === 1,
      status: s.status,
      anonymised: s.anonymised === 1,
      transport: s.transport === 1,
    },
    lines,
    credit: creditAvailable(ctx, s.id),
    owed: lines.filter((l) => open && l.termId === open.id).reduce((a, l) => a + l.balance, 0),
    receipts,
    waivers,
  };
}

export interface StudentListRow {
  id: number;
  admission: string;
  name: string;
  className: string;
  classId: number;
  owed: number;
  credit: number;
  status: string;
}

export function listStudents(
  ctx: Ctx,
  actor: Actor,
  filter: { classId?: number; q?: string; owingOnly?: boolean } = {},
): StudentListRow[] {
  requireStaff(actor, READ);
  const open = openTerm(ctx);
  const rows = ctx.db.all<{
    id: number;
    admission_no: string;
    first_name: string;
    last_name: string;
    anonymised: number;
    class_id: number;
    class_name: string;
    status: string;
    owed: number;
    credit: number;
  }>(
    `SELECT s.id, s.admission_no, s.first_name, s.last_name, s.anonymised, s.class_id, c.name AS class_name, s.status,
            COALESCE((SELECT SUM(${BALANCE_SQL}) FROM line_balances b WHERE b.student_id = s.id AND b.term_id = ?), 0) AS owed,
            (SELECT available FROM credit_pool WHERE student_id = s.id) AS credit
     FROM students s JOIN classes c ON c.id = s.class_id ORDER BY c.level, s.admission_no`,
    open?.id ?? -1,
  );
  const q = filter.q?.trim().toLowerCase();
  return rows
    .filter(
      (r) =>
        (filter.classId === undefined || r.class_id === filter.classId) && (!filter.owingOnly || r.owed > 0),
    )
    .filter(
      (r) =>
        !q ||
        r.admission_no.toLowerCase().includes(q) ||
        `${r.first_name} ${r.last_name}`.toLowerCase().includes(q),
    )
    .map((r) => ({
      id: r.id,
      admission: r.admission_no,
      name: displayName(r as unknown as StudentRow),
      className: r.class_name,
      classId: r.class_id,
      owed: r.owed,
      credit: r.credit,
      status: r.status,
    }));
}

export interface ClassBalanceReport {
  term: { id: number; name: string; status: string };
  className: string;
  generatedOn: string;
  rows: {
    admission: string;
    firstName: string;
    invoiced: number;
    broughtForward: number;
    paid: number;
    waived: number;
    balance: number;
  }[];
  totals: { invoiced: number; broughtForward: number; paid: number; waived: number; balance: number };
}

/** Printable: admission number and first name only, so a printout left on a desk says as little as possible. */
export function classBalanceReport(
  ctx: Ctx,
  actor: Actor,
  classId: number,
  termId?: number,
): ClassBalanceReport {
  requireStaff(actor, READ);
  const term = termId === undefined ? openTerm(ctx) : requireTerm(ctx, termId);
  if (!term) throw new AppError('not_found', 'There is no open term.');
  const cls = ctx.db.one<{ name: string }>('SELECT name FROM classes WHERE id = ?', classId);
  if (!cls) throw new AppError('not_found', 'That class does not exist.');
  const rows = ctx.db
    .all<{
      admission_no: string;
      first_name: string;
      anonymised: number;
      invoiced: number;
      bf: number;
      paid: number;
      waived: number;
      balance: number;
    }>(
      `SELECT s.admission_no, s.first_name, s.anonymised,
              SUM(CASE WHEN b.kind = 'fee' THEN b.invoiced ELSE 0 END) AS invoiced,
              SUM(CASE WHEN b.kind = 'arrears_bf' THEN b.invoiced ELSE 0 END) AS bf,
              SUM(b.allocated + b.credit_applied) AS paid, SUM(b.waived) AS waived, SUM(${BALANCE_SQL}) AS balance
       FROM line_balances b JOIN students s ON s.id = b.student_id
       WHERE b.term_id = ? AND s.class_id = ? GROUP BY s.id ORDER BY s.admission_no`,
      term.id,
      classId,
    )
    .map((r) => ({
      admission: r.admission_no,
      firstName: r.anonymised ? 'Student' : r.first_name,
      invoiced: r.invoiced,
      broughtForward: r.bf,
      paid: r.paid,
      waived: r.waived,
      balance: r.balance,
    }));
  const sum = (k: 'invoiced' | 'broughtForward' | 'paid' | 'waived' | 'balance') =>
    rows.reduce((a, r) => a + r[k], 0);
  return {
    term: { id: term.id, name: term.name, status: term.status },
    className: cls.name,
    generatedOn: nairobiDate(ctx.clock.now()),
    rows,
    totals: {
      invoiced: sum('invoiced'),
      broughtForward: sum('broughtForward'),
      paid: sum('paid'),
      waived: sum('waived'),
      balance: sum('balance'),
    },
  };
}

export interface ReceiptView {
  number: number;
  issuedAt: number;
  voided: { reason: string; at: number } | null;
  school: { name: string; paybill: string };
  payment: {
    amount: number;
    channel: string;
    provider: string;
    mpesaReceipt: string;
    payerMasked: string | null;
    receivedAt: number;
  };
  children: {
    studentId: number;
    admission: string;
    firstName: string;
    className: string;
    lines: ReceiptSnapshot['children'][number]['lines'];
    creditAdded: number;
    balanceAfter: number;
    creditAfter: number;
  }[];
}

/** `scope` limits what a guardian can read: only receipts that touched one of their own children. */
export function receiptView(ctx: Ctx, number: number, scope: { guardianId: number } | 'staff'): ReceiptView {
  const r = ctx.db.one<{ id: number; issued_at: number; snapshot: string; payment_id: number }>(
    'SELECT id, issued_at, snapshot, payment_id FROM receipts WHERE number = ?',
    number,
  );
  if (!r) throw new AppError('not_found', 'There is no such receipt.');
  const snap = JSON.parse(r.snapshot) as ReceiptSnapshot;
  if (scope !== 'staff') {
    const mine = snap.children.some((c) =>
      ctx.db.one(
        'SELECT 1 FROM guardian_students WHERE guardian_id = ? AND student_id = ?',
        scope.guardianId,
        c.studentId,
      ),
    );
    if (!mine) throw new AppError('not_found', 'There is no such receipt.');
  }
  const p = ctx.db.one<{
    amount: number;
    channel: string;
    provider: string;
    mpesa_receipt: string;
    payer_masked: string | null;
    received_at: number;
  }>(
    'SELECT amount, channel, provider, mpesa_receipt, payer_masked, received_at FROM payments WHERE id = ?',
    r.payment_id,
  ) as {
    amount: number;
    channel: string;
    provider: string;
    mpesa_receipt: string;
    payer_masked: string | null;
    received_at: number;
  };
  const v = ctx.db.one<{ reason: string; voided_at: number }>(
    'SELECT reason, voided_at FROM receipt_voids WHERE receipt_id = ?',
    r.id,
  );
  const school = ctx.db.one<{ name: string; paybill: string }>(
    'SELECT name, paybill FROM school WHERE id = 1',
  ) ?? { name: 'School', paybill: '' };
  return {
    number,
    issuedAt: r.issued_at,
    voided: v ? { reason: v.reason, at: v.voided_at } : null,
    school,
    payment: {
      amount: p.amount,
      channel: p.channel,
      provider: p.provider,
      mpesaReceipt: p.mpesa_receipt,
      payerMasked: p.payer_masked,
      receivedAt: p.received_at,
    },
    children: snap.children.map((c) => {
      const st = requireStudent(ctx, c.studentId);
      const cls =
        ctx.db.one<{ name: string }>('SELECT name FROM classes WHERE id = ?', st.class_id)?.name ?? '';
      return {
        studentId: c.studentId,
        admission: st.admission_no,
        firstName: st.anonymised ? 'Student' : st.first_name,
        className: cls,
        lines: c.lines,
        creditAdded: c.creditAdded,
        balanceAfter: c.balanceAfter,
        creditAfter: c.creditAfter,
      };
    }),
  };
}

export function listPayments(ctx: Ctx, actor: Actor, limit = 100) {
  requireStaff(actor, READ);
  return ctx.db
    .all<{
      id: number;
      receipt_no: number | null;
      amount: number;
      channel: string;
      provider: string;
      mpesa_receipt: string;
      received_at: number;
      payer_masked: string | null;
      voided: number;
      status: string;
      children: string | null;
    }>(
      `SELECT p.id, r.number AS receipt_no, p.amount, p.channel, p.provider, p.mpesa_receipt, p.received_at, p.payer_masked,
              EXISTS (SELECT 1 FROM receipt_voids v WHERE v.receipt_id = r.id) AS voided,
              CASE WHEN r.id IS NULL THEN 'unidentified' ELSE 'applied' END AS status,
              (SELECT group_concat(DISTINCT s.admission_no) FROM allocations a JOIN students s ON s.id = a.student_id WHERE a.payment_id = p.id) AS children
       FROM payments p LEFT JOIN receipts r ON r.payment_id = p.id ORDER BY p.received_at DESC, p.id DESC LIMIT ?`,
      limit,
    )
    .map((p) => ({
      id: p.id,
      receiptNumber: p.receipt_no,
      amount: p.amount,
      channel: p.channel,
      provider: p.provider,
      mpesaReceipt: p.mpesa_receipt,
      receivedAt: p.received_at,
      payerMasked: p.payer_masked,
      voided: p.voided === 1,
      status: p.status,
      admissions: p.children ? p.children.split(',') : [],
    }));
}

export interface Structure {
  terms: TermRow[];
  classes: { id: number; name: string; level: number }[];
  heads: { id: number; code: string; name: string; priority: number; applies_to: string; system: number }[];
  fees: { id: number; term_id: number; class_id: number; fee_head_id: number; amount: number }[];
  school: { name: string; paybill: string } | null;
}

export function listStructure(ctx: Ctx, actor: Actor): Structure {
  requireStaff(actor, READ);
  return {
    terms: ctx.db.all<TermRow>('SELECT * FROM terms ORDER BY seq'),
    classes: ctx.db.all('SELECT * FROM classes ORDER BY level'),
    heads: ctx.db.all('SELECT * FROM fee_heads ORDER BY system, priority, id'),
    fees: ctx.db.all('SELECT * FROM fee_structures'),
    school: ctx.db.one('SELECT name, paybill FROM school WHERE id = 1') ?? null,
  };
}

/** Reminder drafts. They are text for a person to read and edit; this app has no SMS provider and sends nothing. */
export function reminderDrafts(
  ctx: Ctx,
  actor: Actor,
): {
  studentId: number;
  admission: string;
  firstName: string;
  className: string;
  owed: number;
  guardianPhone: string | null;
  text: string;
}[] {
  requireStaff(actor, ['bursar', 'approver']);
  const term = openTerm(ctx);
  if (!term) return [];
  const school = ctx.db.one<{ name: string; paybill: string }>(
    'SELECT name, paybill FROM school WHERE id = 1',
  );
  return listStudents(ctx, actor, { owingOnly: true })
    .filter((s) => s.status === 'active')
    .map((s) => {
      const st = requireStudent(ctx, s.id);
      const g = ctx.db.one<{ phone_masked: string }>(
        `SELECT g.phone_masked FROM guardians g JOIN guardian_students gs ON gs.guardian_id = g.id WHERE gs.student_id = ? AND g.erased = 0 ORDER BY g.id LIMIT 1`,
        s.id,
      );
      const first = st.anonymised ? 'your child' : st.first_name;
      return {
        studentId: s.id,
        admission: s.admission,
        firstName: first,
        className: s.className,
        owed: s.owed,
        guardianPhone: g?.phone_masked ?? null,
        text: `${school?.name ?? 'The school'}: the fee balance for ${first} (admission ${s.admission}) for ${term.name} is ${formatKes(s.owed)}. You can pay by M-Pesa paybill ${school?.paybill ?? ''}, account ${s.admission}. If this looks wrong, please contact the school office so we can check it with you.`,
      };
    });
}

export function paymentRequestsOpen(ctx: Ctx, actor: Actor) {
  requireStaff(actor, READ);
  return ctx.db.all<{
    public_id: string;
    state: string;
    amount: number;
    provider: string;
    created_at: number;
  }>(
    `SELECT public_id, state, amount, provider, created_at FROM payment_requests WHERE state IN ('awaiting', 'sending', 'created') ORDER BY id DESC LIMIT 20`,
  );
}
