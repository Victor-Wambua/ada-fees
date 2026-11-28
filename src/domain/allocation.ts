import { AppError } from '../shared/errors.ts';
import { isKes } from '../shared/money.ts';

/**
 * Allocation rules, as pure functions. No I/O, no clock, no randomness: the same input always gives the same
 * output, whatever order the lines arrive in. The database only stores what these return.
 *
 * A "line" is one fee head of one child's invoice for one term, with what is still owed on it. The order money
 * is poured into lines is: the start date of the term the debt originally belongs to (oldest first), then the
 * school's fee-head priority (lower number first), then student id, then line id.
 */
export interface OpenLine {
  lineId: number;
  studentId: number;
  /** `YYYY-MM-DD` start of the term the debt originally belongs to. Carried arrears keep the old date. */
  originTermStart: string;
  /** Lower is paid first within a term. Configurable per school through fee heads. */
  headPriority: number;
  /** What is still owed. Always a positive integer: paid-up lines are not passed in. */
  balance: number;
}

/** One piece of a payment. `lineId` is null for a credit (money the child has paid ahead). */
export interface Allocation {
  studentId: number;
  lineId: number | null;
  amount: number;
}

export interface Split {
  studentId: number;
  amount: number;
}

export interface AllocateInput {
  amount: number;
  lines: readonly OpenLine[];
  /** The guardian's choice across siblings. Must sum to `amount`. Omit for oldest-arrears-first across all lines. */
  split?: readonly Split[];
  /** Who a remainder is credited to when no split names someone. */
  creditStudentId: number;
}

export function compareLines(a: OpenLine, b: OpenLine): number {
  if (a.originTermStart !== b.originTermStart) return a.originTermStart < b.originTermStart ? -1 : 1;
  if (a.headPriority !== b.headPriority) return a.headPriority - b.headPriority;
  if (a.studentId !== b.studentId) return a.studentId - b.studentId;
  return a.lineId - b.lineId;
}

export interface Poured {
  allocations: Allocation[];
  /** What was left after every line was full. */
  remainder: number;
}

/** Pours `amount` into `lines` in the fixed order, filling each before the next. */
export function pour(amount: number, lines: readonly OpenLine[]): Poured {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new AppError('validation', 'Amount must be a whole number of shillings.');
  }
  const allocations: Allocation[] = [];
  let left = amount;
  for (const line of [...lines].sort(compareLines)) {
    if (left === 0) break;
    if (!isKes(line.balance)) {
      throw new AppError('invariant', `Line ${line.lineId} has an invalid balance.`);
    }
    const take = Math.min(left, line.balance);
    allocations.push({ studentId: line.studentId, lineId: line.lineId, amount: take });
    left -= take;
  }
  return { allocations, remainder: left };
}

/**
 * Splits one payment into allocations.
 *
 * - With no `split`: oldest arrears first across every line passed in; any remainder is a credit for
 *   `creditStudentId`.
 * - With a `split`: each named child gets exactly their amount, poured oldest-first into that child's own
 *   lines; whatever exceeds what that child owes becomes that child's credit.
 *
 * The sum of the returned amounts always equals `amount`. No line receives more than its balance.
 */
export function allocate(input: AllocateInput): Allocation[] {
  const { amount, lines, split, creditStudentId } = input;
  if (!isKes(amount)) throw new AppError('validation', 'Amount must be a whole number of shillings.');

  const out: Allocation[] = [];
  if (split === undefined) {
    const { allocations, remainder } = pour(amount, lines);
    out.push(...allocations);
    if (remainder > 0) out.push({ studentId: creditStudentId, lineId: null, amount: remainder });
    return out;
  }

  if (split.length === 0) throw new AppError('validation', 'Choose at least one child to pay for.');
  const seen = new Set<number>();
  let total = 0;
  for (const s of split) {
    if (!isKes(s.amount)) throw new AppError('validation', 'Each child needs a whole number of shillings.');
    if (seen.has(s.studentId)) throw new AppError('validation', 'A child appears twice in the split.');
    seen.add(s.studentId);
    total += s.amount;
  }
  if (total !== amount) {
    throw new AppError('validation', `The split adds up to ${total}, not ${amount}.`);
  }
  for (const s of [...split].sort((a, b) => a.studentId - b.studentId)) {
    const { allocations, remainder } = pour(
      s.amount,
      lines.filter((l) => l.studentId === s.studentId),
    );
    out.push(...allocations);
    if (remainder > 0) out.push({ studentId: s.studentId, lineId: null, amount: remainder });
  }
  return out;
}

/** The default split for a guardian: every child's total owed, oldest first, with the rest on the first child. */
export function defaultSplit(
  amount: number,
  lines: readonly OpenLine[],
  studentIds: readonly number[],
): Split[] {
  const first = [...studentIds].sort((a, b) => a - b)[0];
  if (first === undefined) return [];
  const { allocations, remainder } = pour(amount, lines);
  const byStudent = new Map<number, number>();
  for (const a of allocations) byStudent.set(a.studentId, (byStudent.get(a.studentId) ?? 0) + a.amount);
  if (remainder > 0) byStudent.set(first, (byStudent.get(first) ?? 0) + remainder);
  return [...byStudent]
    .map(([studentId, amt]) => ({ studentId, amount: amt }))
    .sort((a, b) => a.studentId - b.studentId);
}
