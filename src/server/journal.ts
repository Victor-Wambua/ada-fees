import { AppError } from '../shared/errors.ts';
import { actorLabel, type Actor, type Ctx } from './context.ts';

export type AccountCode = '1000' | '1100' | '2000' | '2100' | '4000' | '5000';

export interface PostLine {
  account: AccountCode;
  debit?: number;
  credit?: number;
}

/**
 * Posts one balanced journal entry. The entry declares its total up front; a trigger refuses any line that would
 * take either side past that total, and this function refuses to finish unless both sides equal it exactly (SQLite
 * has no deferred constraints, so the trigger is the upper bound and this is the equality).
 */
export function post(
  ctx: Ctx,
  actor: Actor,
  entry: { kind: string; refType: string; refId: number; memo: string },
  lines: PostLine[],
): number {
  const used = lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
  const debit = used.reduce((a, l) => a + (l.debit ?? 0), 0);
  const credit = used.reduce((a, l) => a + (l.credit ?? 0), 0);
  if (debit !== credit || debit <= 0) {
    throw new AppError('invariant', 'The journal entry does not balance. Nothing was changed.');
  }
  const { lastId } = ctx.db.run(
    `INSERT INTO journal_entries (kind, ref_type, ref_id, memo, total, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    entry.kind,
    entry.refType,
    entry.refId,
    entry.memo,
    debit,
    ctx.clock.now(),
    actorLabel(actor),
  );
  for (const l of used) {
    ctx.db.run(
      'INSERT INTO journal_lines (entry_id, account, debit, credit) VALUES (?, ?, ?, ?)',
      lastId,
      l.account,
      l.debit ?? 0,
      l.credit ?? 0,
    );
  }
  const check = ctx.db.one<{ d: number; c: number }>(
    'SELECT SUM(debit) AS d, SUM(credit) AS c FROM journal_lines WHERE entry_id = ?',
    lastId,
  );
  if (check?.d !== debit || check?.c !== credit) {
    throw new AppError('invariant', 'The journal entry did not store completely. Nothing was changed.');
  }
  return lastId;
}

export interface LedgerReport {
  balanced: boolean;
  debit: number;
  credit: number;
  unbalancedEntries: number[];
  /** Does the journal agree with the tables it summarises? Each is true when the two sides match. */
  receivableMatchesLines: boolean;
  creditsMatchPool: boolean;
  cashMatchesPayments: boolean;
  suspenseMatchesUnidentified: boolean;
  accounts: { code: string; name: string; type: string; balance: number }[];
}

/**
 * Re-derives the books from first principles and compares. The dashboard shows the result; the tests call it after
 * random sequences of operations. "Balanced" alone is not enough: the journal must also agree with the invoice lines,
 * allocations and payments it describes.
 */
export function verifyLedger(ctx: Ctx): LedgerReport {
  const db = ctx.db;
  const totals = db.one<{ d: number; c: number }>(
    'SELECT COALESCE(SUM(debit), 0) AS d, COALESCE(SUM(credit), 0) AS c FROM journal_lines',
  ) as { d: number; c: number };
  const unbalanced = db.all<{ entry_id: number }>(
    'SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(debit) <> SUM(credit)',
  );
  const accounts = db
    .all<{ code: string; name: string; type: string; normal: string; debit: number; credit: number }>(
      'SELECT * FROM account_balances ORDER BY code',
    )
    .map((a) => ({
      code: a.code,
      name: a.name,
      type: a.type,
      balance: a.normal === 'debit' ? a.debit - a.credit : a.credit - a.debit,
    }));
  const bal = (code: string) => accounts.find((a) => a.code === code)?.balance ?? 0;

  const owed =
    db.one<{ n: number }>(
      `SELECT COALESCE(SUM(invoiced - allocated - credit_applied - waived - carried), 0) AS n FROM line_balances`,
    )?.n ?? 0;
  const pool = db.one<{ n: number }>('SELECT COALESCE(SUM(available), 0) AS n FROM credit_pool')?.n ?? 0;
  const cash = db.one<{ n: number }>('SELECT COALESCE(SUM(amount), 0) AS n FROM payments')?.n ?? 0;
  const voided =
    db.one<{ n: number }>(
      `SELECT COALESCE(SUM(p.amount), 0) AS n FROM receipt_voids v JOIN receipts r ON r.id = v.receipt_id JOIN payments p ON p.id = r.payment_id`,
    )?.n ?? 0;
  const unidentified =
    db.one<{ n: number }>(
      `SELECT COALESCE(SUM(p.amount), 0) AS n FROM payments p WHERE NOT EXISTS (SELECT 1 FROM allocations a WHERE a.payment_id = p.id)`,
    )?.n ?? 0;

  return {
    balanced: totals.d === totals.c && unbalanced.length === 0,
    debit: totals.d,
    credit: totals.c,
    unbalancedEntries: unbalanced.map((u) => u.entry_id),
    receivableMatchesLines: bal('1100') === owed,
    creditsMatchPool: bal('2000') === pool,
    cashMatchesPayments: bal('1000') === cash - voided,
    suspenseMatchesUnidentified: bal('2100') === unidentified,
    accounts,
  };
}

export function ledgerIsSound(r: LedgerReport): boolean {
  return (
    r.balanced &&
    r.receivableMatchesLines &&
    r.creditsMatchPool &&
    r.cashMatchesPayments &&
    r.suspenseMatchesUnidentified
  );
}
