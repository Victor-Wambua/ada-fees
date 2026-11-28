/**
 * The schema. Money rules live here as constraints and triggers so that a bug in the application layer cannot break
 * them: append-only tables, gapless receipt numbers, entries that cannot exceed their total, balances that cannot go
 * below zero, a frozen closed term, and separation of duties on waivers.
 *
 * Amounts are whole shillings (INTEGER). Times are UTC epoch milliseconds. Dates are `YYYY-MM-DD` in Nairobi.
 */
export const SCHEMA_VERSION = 1;

const APPEND_ONLY = [
  'payments',
  'allocations',
  'receipts',
  'receipt_voids',
  'sandbox_receipts',
  'journal_entries',
  'journal_lines',
  'audit_log',
  'invoices',
  'invoice_lines',
  'credit_applications',
  'carry_forwards',
  'term_closures',
  'imports',
  'import_rows',
];

const appendOnlyTriggers = APPEND_ONLY.map(
  (t) => `
CREATE TRIGGER ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} is append-only: record a correction as a new row'); END;
CREATE TRIGGER ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, '${t} is append-only: record a correction as a new row'); END;`,
).join('\n');

export const SCHEMA = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

CREATE TABLE school (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  paybill TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'KES' CHECK (currency = 'KES')
) STRICT;

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('bursar', 'approver', 'viewer')),
  pin_hash TEXT NOT NULL,
  pin_salt TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  lock_level INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('staff', 'guardian')),
  user_id INTEGER REFERENCES users(id),
  guardian_id INTEGER REFERENCES guardians(id),
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK ((kind = 'staff' AND user_id IS NOT NULL) OR (kind = 'guardian' AND guardian_id IS NOT NULL))
) STRICT;

CREATE TABLE rate_events (key TEXT NOT NULL, at INTEGER NOT NULL) STRICT;
CREATE INDEX rate_events_key ON rate_events(key, at);

CREATE TABLE terms (
  id INTEGER PRIMARY KEY,
  seq INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('upcoming', 'open', 'closed')),
  CHECK (starts_on < ends_on)
) STRICT;
CREATE UNIQUE INDEX one_open_term ON terms(status) WHERE status = 'open';

CREATE TABLE classes (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, level INTEGER NOT NULL) STRICT;

CREATE TABLE fee_heads (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  priority INTEGER NOT NULL CHECK (priority BETWEEN 0 AND 99),
  applies_to TEXT NOT NULL CHECK (applies_to IN ('all', 'boarding', 'transport')),
  system INTEGER NOT NULL DEFAULT 0 CHECK (system IN (0, 1))
) STRICT;

CREATE TABLE fee_structures (
  id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL REFERENCES terms(id),
  class_id INTEGER NOT NULL REFERENCES classes(id),
  fee_head_id INTEGER NOT NULL REFERENCES fee_heads(id),
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 10000000),
  UNIQUE (term_id, class_id, fee_head_id)
) STRICT;

CREATE TABLE students (
  id INTEGER PRIMARY KEY,
  admission_no TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  class_id INTEGER NOT NULL REFERENCES classes(id),
  boarding INTEGER NOT NULL DEFAULT 0 CHECK (boarding IN (0, 1)),
  transport INTEGER NOT NULL DEFAULT 0 CHECK (transport IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  anonymised INTEGER NOT NULL DEFAULT 0 CHECK (anonymised IN (0, 1))
) STRICT;

CREATE TABLE guardians (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  erased INTEGER NOT NULL DEFAULT 0 CHECK (erased IN (0, 1))
) STRICT;
CREATE TABLE guardian_students (
  guardian_id INTEGER NOT NULL REFERENCES guardians(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  PRIMARY KEY (guardian_id, student_id)
) STRICT;

CREATE TABLE invoices (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  term_id INTEGER NOT NULL REFERENCES terms(id),
  created_at INTEGER NOT NULL,
  UNIQUE (student_id, term_id)
) STRICT;

CREATE TABLE invoice_lines (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  term_id INTEGER NOT NULL REFERENCES terms(id),
  fee_head_id INTEGER NOT NULL REFERENCES fee_heads(id),
  kind TEXT NOT NULL CHECK (kind IN ('fee', 'arrears_bf')),
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 10000000),
  origin_term_id INTEGER NOT NULL REFERENCES terms(id),
  created_at INTEGER NOT NULL,
  UNIQUE (invoice_id, fee_head_id)
) STRICT;

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('prompt', 'paybill')),
  provider TEXT NOT NULL CHECK (provider IN ('gateway_mock', 'simulator', 'statement')),
  amount INTEGER NOT NULL CHECK (amount > 0 AND amount <= 10000000),
  currency TEXT NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  external_id TEXT,
  mpesa_receipt TEXT NOT NULL,
  payer_masked TEXT,
  account_ref TEXT,
  guardian_id INTEGER REFERENCES guardians(id),
  request_id INTEGER,
  import_id INTEGER,
  received_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX payments_receipt_unique ON payments(mpesa_receipt);
CREATE UNIQUE INDEX payments_external_unique ON payments(external_id) WHERE external_id IS NOT NULL;
CREATE INDEX payments_received ON payments(received_at);

CREATE TABLE allocations (
  id INTEGER PRIMARY KEY,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  invoice_line_id INTEGER REFERENCES invoice_lines(id),
  kind TEXT NOT NULL CHECK (kind IN ('fee', 'credit')),
  amount INTEGER NOT NULL,
  reverses_id INTEGER REFERENCES allocations(id),
  created_at INTEGER NOT NULL,
  CHECK ((kind = 'fee' AND invoice_line_id IS NOT NULL) OR (kind = 'credit' AND invoice_line_id IS NULL)),
  CHECK ((reverses_id IS NULL AND amount > 0) OR (reverses_id IS NOT NULL AND amount < 0))
) STRICT;
CREATE UNIQUE INDEX allocations_reverses_unique ON allocations(reverses_id) WHERE reverses_id IS NOT NULL;
CREATE INDEX allocations_line ON allocations(invoice_line_id);
CREATE INDEX allocations_payment ON allocations(payment_id);

CREATE TABLE credit_applications (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  invoice_line_id INTEGER NOT NULL REFERENCES invoice_lines(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE carry_forwards (
  id INTEGER PRIMARY KEY,
  closing_term_id INTEGER NOT NULL REFERENCES terms(id),
  student_id INTEGER NOT NULL REFERENCES students(id),
  from_line_id INTEGER NOT NULL REFERENCES invoice_lines(id),
  to_line_id INTEGER NOT NULL REFERENCES invoice_lines(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE waivers (
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  invoice_line_id INTEGER NOT NULL REFERENCES invoice_lines(id),
  kind TEXT NOT NULL CHECK (kind IN ('bursary', 'waiver')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 200),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'rejected')),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  requested_at INTEGER NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_at INTEGER,
  decision_note TEXT,
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  CHECK ((status = 'requested' AND decided_by IS NULL) OR (status <> 'requested' AND decided_by IS NOT NULL))
) STRICT;

CREATE TABLE receipts (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  payment_id INTEGER NOT NULL UNIQUE REFERENCES payments(id),
  issued_at INTEGER NOT NULL,
  issued_by INTEGER REFERENCES users(id),
  snapshot TEXT NOT NULL
) STRICT;

CREATE TABLE receipt_voids (
  id INTEGER PRIMARY KEY,
  receipt_id INTEGER NOT NULL UNIQUE REFERENCES receipts(id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 200),
  voided_by INTEGER NOT NULL REFERENCES users(id),
  voided_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sandbox_receipts (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  request_id INTEGER NOT NULL UNIQUE,
  mpesa_receipt TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount = 1),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE accounts (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset', 'liability', 'income', 'expense')),
  normal TEXT NOT NULL CHECK (normal IN ('debit', 'credit'))
) STRICT;

CREATE TABLE journal_entries (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ref_type TEXT NOT NULL,
  ref_id INTEGER NOT NULL,
  memo TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total > 0),
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
) STRICT;

CREATE TABLE journal_lines (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  account TEXT NOT NULL REFERENCES accounts(code),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  currency TEXT NOT NULL DEFAULT 'KES' CHECK (currency = 'KES'),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
) STRICT;
CREATE INDEX journal_lines_entry ON journal_lines(entry_id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('staff', 'guardian', 'system')),
  actor_id INTEGER,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  detail TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
) STRICT;

CREATE TABLE imports (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  uploaded_at INTEGER NOT NULL,
  rows_total INTEGER NOT NULL,
  rows_applied INTEGER NOT NULL,
  rows_duplicate INTEGER NOT NULL,
  rows_exception INTEGER NOT NULL,
  rows_skipped INTEGER NOT NULL,
  rows_invalid INTEGER NOT NULL
) STRICT;

CREATE TABLE import_rows (
  id INTEGER PRIMARY KEY,
  import_id INTEGER NOT NULL REFERENCES imports(id),
  line_no INTEGER NOT NULL,
  receipt TEXT,
  amount INTEGER,
  account_raw TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('applied', 'duplicate', 'exception', 'skipped', 'invalid')),
  payment_id INTEGER REFERENCES payments(id),
  note TEXT
) STRICT;

CREATE TABLE exceptions (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('unmatched_account', 'invalid_row', 'gateway_review', 'gateway_mismatch')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'parked', 'dismissed')),
  payment_id INTEGER REFERENCES payments(id),
  request_id INTEGER,
  import_id INTEGER REFERENCES imports(id),
  receipt TEXT,
  amount INTEGER,
  account_raw TEXT,
  detail TEXT NOT NULL,
  suggestions TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_at INTEGER,
  note TEXT,
  student_id INTEGER REFERENCES students(id)
) STRICT;
CREATE INDEX exceptions_status ON exceptions(status);

CREATE TABLE payment_requests (
  id INTEGER PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  guardian_id INTEGER NOT NULL REFERENCES guardians(id),
  provider TEXT NOT NULL CHECK (provider IN ('gateway_mock', 'gateway_sandbox', 'simulator')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  charge INTEGER NOT NULL CHECK (charge > 0),
  is_test INTEGER NOT NULL DEFAULT 0 CHECK (is_test IN (0, 1)),
  phone_masked TEXT NOT NULL,
  split_json TEXT NOT NULL,
  credit_student_id INTEGER NOT NULL REFERENCES students(id),
  create_key TEXT NOT NULL UNIQUE,
  gateway_key TEXT NOT NULL UNIQUE,
  gateway_payment_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('created', 'sending', 'awaiting', 'recorded', 'failed', 'cancelled', 'timed_out', 'needs_review', 'mismatch', 'test_succeeded')),
  result_text TEXT,
  mpesa_receipt TEXT,
  payment_id INTEGER REFERENCES payments(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_polled_at INTEGER NOT NULL DEFAULT 0,
  retry_after_until INTEGER NOT NULL DEFAULT 0
) STRICT;

CREATE TABLE term_closures (
  id INTEGER PRIMARY KEY,
  term_id INTEGER NOT NULL UNIQUE REFERENCES terms(id),
  closed_at INTEGER NOT NULL,
  closed_by INTEGER NOT NULL REFERENCES users(id),
  summary TEXT NOT NULL
) STRICT;

CREATE VIEW line_balances AS
SELECT l.id AS line_id, l.invoice_id, l.student_id, l.term_id, l.fee_head_id, l.kind, l.origin_term_id,
  l.amount AS invoiced,
  COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.invoice_line_id = l.id), 0) AS allocated,
  COALESCE((SELECT SUM(c.amount) FROM credit_applications c WHERE c.invoice_line_id = l.id), 0) AS credit_applied,
  COALESCE((SELECT SUM(w.amount) FROM waivers w WHERE w.invoice_line_id = l.id AND w.status = 'approved'), 0) AS waived,
  COALESCE((SELECT SUM(f.amount) FROM carry_forwards f WHERE f.from_line_id = l.id), 0) AS carried
FROM invoice_lines l;

CREATE VIEW credit_pool AS
SELECT s.id AS student_id,
  COALESCE((SELECT SUM(a.amount) FROM allocations a WHERE a.student_id = s.id AND a.kind = 'credit'), 0)
  - COALESCE((SELECT SUM(c.amount) FROM credit_applications c WHERE c.student_id = s.id), 0) AS available
FROM students s;

CREATE VIEW account_balances AS
SELECT a.code, a.name, a.type, a.normal,
  COALESCE(SUM(j.debit), 0) AS debit, COALESCE(SUM(j.credit), 0) AS credit
FROM accounts a LEFT JOIN journal_lines j ON j.account = a.code
GROUP BY a.code;

CREATE TRIGGER journal_line_within_total BEFORE INSERT ON journal_lines
WHEN (SELECT COALESCE(SUM(debit), 0) FROM journal_lines WHERE entry_id = NEW.entry_id) + NEW.debit
       > (SELECT total FROM journal_entries WHERE id = NEW.entry_id)
  OR (SELECT COALESCE(SUM(credit), 0) FROM journal_lines WHERE entry_id = NEW.entry_id) + NEW.credit
       > (SELECT total FROM journal_entries WHERE id = NEW.entry_id)
BEGIN SELECT RAISE(ABORT, 'a journal entry cannot take more than its total on either side'); END;

CREATE TRIGGER receipts_gapless BEFORE INSERT ON receipts
WHEN NEW.number <> (SELECT COALESCE(MAX(number), 0) + 1 FROM receipts)
BEGIN SELECT RAISE(ABORT, 'receipt numbers must follow on without a gap'); END;

CREATE TRIGGER sandbox_receipts_gapless BEFORE INSERT ON sandbox_receipts
WHEN NEW.number <> (SELECT COALESCE(MAX(number), 0) + 1 FROM sandbox_receipts)
BEGIN SELECT RAISE(ABORT, 'test receipt numbers must follow on without a gap'); END;

CREATE TRIGGER lines_term_open BEFORE INSERT ON invoice_lines
WHEN (SELECT status FROM terms WHERE id = NEW.term_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'term_closed: this term is closed'); END;

CREATE TRIGGER allocations_term_open BEFORE INSERT ON allocations
WHEN NEW.invoice_line_id IS NOT NULL
  AND (SELECT t.status FROM invoice_lines l JOIN terms t ON t.id = l.term_id WHERE l.id = NEW.invoice_line_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'term_closed: this term is closed'); END;

CREATE TRIGGER credit_applications_term_open BEFORE INSERT ON credit_applications
WHEN (SELECT t.status FROM invoice_lines l JOIN terms t ON t.id = l.term_id WHERE l.id = NEW.invoice_line_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'term_closed: this term is closed'); END;

CREATE TRIGGER waivers_term_open BEFORE UPDATE OF status ON waivers
WHEN NEW.status = 'approved'
  AND (SELECT t.status FROM invoice_lines l JOIN terms t ON t.id = l.term_id WHERE l.id = NEW.invoice_line_id) = 'closed'
BEGIN SELECT RAISE(ABORT, 'term_closed: this term is closed'); END;

CREATE TRIGGER allocations_balance AFTER INSERT ON allocations
WHEN NEW.invoice_line_id IS NOT NULL
  AND (SELECT invoiced - allocated - credit_applied - waived - carried FROM line_balances WHERE line_id = NEW.invoice_line_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a balance would go below zero'); END;

CREATE TRIGGER credit_applications_balance AFTER INSERT ON credit_applications
WHEN (SELECT invoiced - allocated - credit_applied - waived - carried FROM line_balances WHERE line_id = NEW.invoice_line_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a balance would go below zero'); END;

CREATE TRIGGER carry_forwards_balance AFTER INSERT ON carry_forwards
WHEN (SELECT invoiced - allocated - credit_applied - waived - carried FROM line_balances WHERE line_id = NEW.from_line_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a balance would go below zero'); END;

CREATE TRIGGER waivers_balance AFTER UPDATE OF status ON waivers
WHEN NEW.status = 'approved'
  AND (SELECT invoiced - allocated - credit_applied - waived - carried FROM line_balances WHERE line_id = NEW.invoice_line_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a balance would go below zero'); END;

CREATE TRIGGER allocations_credit_pool AFTER INSERT ON allocations
WHEN NEW.kind = 'credit' AND (SELECT available FROM credit_pool WHERE student_id = NEW.student_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a credit would go below zero'); END;

CREATE TRIGGER credit_applications_credit_pool AFTER INSERT ON credit_applications
WHEN (SELECT available FROM credit_pool WHERE student_id = NEW.student_id) < 0
BEGIN SELECT RAISE(ABORT, 'invariant: a credit would go below zero'); END;

CREATE TRIGGER waivers_decide_once BEFORE UPDATE ON waivers
WHEN OLD.status <> 'requested'
  OR NEW.student_id <> OLD.student_id OR NEW.invoice_line_id <> OLD.invoice_line_id OR NEW.amount <> OLD.amount
  OR NEW.kind <> OLD.kind OR NEW.reason <> OLD.reason OR NEW.requested_by <> OLD.requested_by
  OR NEW.requested_at <> OLD.requested_at
BEGIN SELECT RAISE(ABORT, 'a waiver can be decided once and its request cannot be changed'); END;
CREATE TRIGGER waivers_no_delete BEFORE DELETE ON waivers BEGIN SELECT RAISE(ABORT, 'waivers cannot be deleted'); END;
${appendOnlyTriggers}

INSERT INTO fee_heads (code, name, priority, applies_to, system) VALUES ('ARREARS', 'Arrears brought forward', 0, 'all', 1);

INSERT INTO accounts (code, name, type, normal) VALUES
  ('1000', 'M-Pesa clearing', 'asset', 'debit'),
  ('1100', 'Fees receivable', 'asset', 'debit'),
  ('2000', 'Fee credits (paid ahead)', 'liability', 'credit'),
  ('2100', 'Unidentified receipts', 'liability', 'credit'),
  ('4000', 'Fee income', 'income', 'credit'),
  ('5000', 'Bursaries and waivers', 'expense', 'debit');
`;
