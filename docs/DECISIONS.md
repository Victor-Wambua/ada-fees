# Decisions

Short architecture decision records. Each has context, options, the decision and its consequences. They were written
before the code and edited when the build taught me something; the last section says what I would change.

## ADR-01: Real server code running in the browser (static demo)

**Context.** The product is a back-office workflow. A reviewer should be able to open a link and use it, with no
installation and no shared database that a stranger could damage.

**Options.** (a) A hosted Worker and D1 database, shared by everyone. (b) A mock API written for the demo. (c) The
real server code (Hono routes, services, SQL) compiled into the page, with SQLite as WebAssembly, and `fetch('/api')`
answered inside the page.

**Decision.** (c). The same `src/server` code is what a Node or Worker deployment would run. The page swaps three
things: the SQLite driver (`sql.js`), where the database bytes are kept (IndexedDB), and how cookies travel
(`x-ada-cookie` headers, because a script cannot read `Set-Cookie`).

**Consequences.** One visitor, one database, in their browser. A Reset button restores a known state. Roles and
checks are enforced by the server code, not the UI, and the tests drive the same Hono app. Costs: the SQLite
WebAssembly module is 336 KB gzipped, which alone breaks the 300 KB first-load budget (recorded as a deviation in
`docs/ACCEPTANCE.md`); two browser tabs would overwrite each other's database, so a second tab is told to use the
first (Web Locks).

## ADR-02: SQLite behind a small `Db` interface; two drivers

**Context.** The standard asks for integration tests against the real storage engine, not mocks of it.

**Decision.** `Db` is five methods (`exec`, `all`, `one`, `run`, `tx`). The `sql.js` driver is used in the browser and
in tests; `node:sqlite` is the second driver in tests (`npm test` uses it, `npm run test:sqljs` repeats the suite on
`sql.js`). Both are SQLite, so triggers, `CHECK` constraints and `BEGIN IMMEDIATE` behave identically.

**Consequences.** Constraints and triggers do real work (append-only tables, gapless receipt numbers, balanced
entries). The suite proves they behave the same on both engines. A D1 driver would be a third small file.

## ADR-03: Integer shillings and a double-entry journal

**Decision.** Every amount is a JavaScript integer number of Kenyan shillings (whole-shilling input only, no floats,
`Number.isSafeInteger` checked at every boundary), with `currency = 'KES'` stored and checked. The journal has five
accounts: M-Pesa clearing (asset), fees receivable (asset), fee credits (liability: money received for fees not yet
due), unidentified receipts (liability: money received that no child has been chosen for) and bursaries and waivers
(expense). Fee income is recognised when a term is invoiced.

**Why not cents.** The gateway and Safaricom work in whole shillings for this use. Fees are whole shillings. Cents
would add a place to be wrong.

**Enforcement.** `journal_entries` and `journal_lines` reject `UPDATE` and `DELETE` through triggers; a line trigger
rejects a line that would take an entry past its declared total; the posting function checks debits equal credits
before commit. SQLite has no deferred constraints, so "balanced" is enforced by the trigger as an upper bound and by
the function as an equality, and verified again by `verifyLedger()`, which the dashboard shows.

## ADR-04: Allocation is a pure function; the database only stores its result

**Decision.** `allocate()` in `src/domain/allocation.ts` takes a payment amount, the open lines (with balances) and a
policy, and returns allocations. No I/O, no clock, no randomness. Order: the line's originating term start, then the
school's fee-head priority, then student id, then line id. A split across siblings is explicit per child; without
one, all siblings' lines are poured into in that same order. A remainder becomes a visible **credit** for a named
child, never a negative balance.

**Consequences.** Property tests (fast-check) state the rules: allocations sum to the payment, no line is
over-allocated, a later line gets money only if every earlier line is full, the result does not depend on input
order, and credit appears only when every line of that child is full.

## ADR-05: Append-only means triggers, and corrections are new rows

**Decision.** `payments`, `allocations`, `receipts`, `journal_entries`, `journal_lines`, `audit_log` and the credit and
carry-forward tables reject `UPDATE` and `DELETE`. A void is a `receipt_voids` row plus reversing journal lines and
**negative allocation rows that point at the allocation they reverse**. The original receipt number is never reused.
Receipt numbers are gapless because a `BEFORE INSERT` trigger accepts only `max(number) + 1` and the insert runs in a
`BEGIN IMMEDIATE` transaction that rolls back whole on any failure.

**Consequences.** History cannot be edited by a bug in the application layer. A reviewer can read the tables and see
what happened. Workflow tables (waiver requests, exceptions, payment requests) are mutable on purpose and audited.

## ADR-06: Never apply an uncertain match

**Decision.** A statement row is applied automatically only when its account number equals an active admission
number after normalising case and spaces. Anything else is recorded as a payment into **unidentified receipts** (the
money has arrived; the ledger says so) with an exception that holds fuzzy suggestions. A person chooses a child. The
suggestions come from edit distance, transposition and digit-confusion rules and are never applied by themselves.

**Consequences.** More items for the bursar than a "best guess" system would leave, in exchange for the property
that no child's account is credited on a guess. `needs_review` payments from the gateway are handled the same way:
they are never recorded as money received, they go to a person, and the way to resolve one is the statement row.

## ADR-07: Gateway rules

**Decision.** The gateway sits behind a `GatewayClient` interface. The request id is persisted with its
`Idempotency-Key` before the call. The `reference` is a short opaque id (`AF` plus eight characters), never a child's
name. The server polls on demand, asks no more often than every 1.2 s, honours `Retry-After`, and treats
`payment.status` as the only truth. On `succeeded` it checks amount, reference, currency and the presence of an
M-Pesa receipt before recording; any mismatch becomes an exception. Recording is idempotent by gateway payment id
**and** by M-Pesa receipt (unique indexes), so a replay, a reload or two tabs cannot double-record. A paybill
statement row with the same M-Pesa receipt is recognised as the same money (a prompt payment also appears on the
statement).

**Sandbox.** Opt-in behind an acknowledgement shown every time and never stored, KES 1 flat, no phone prefill. A
sandbox payment becomes a `test` receipt in its own series, with no allocation and no journal entry, so it cannot touch
a balance.

**Over-cap.** The mock key caps a prompt at KES 1,000. The parent view reads the cap from `/v1/config`, explains it and
offers the permitted amount. An in-page simulator (same interface, same states, no cap) is offered for larger
amounts and when the gateway is unreachable.

## ADR-08: Authentication and the guardian view

**Decision.** Staff sign in with a username and a six-digit PIN. PINs are stored as scrypt hashes (N=16384, r=8, p=1,
16-byte salt, `@noble/hashes`, the same library in Node and the browser so no `node:crypto` shim is needed). Five
failures lock the account for a doubling interval. Sessions are random 128-bit tokens, stored hashed, expiring after
12 hours, or after 30 minutes without use. State-changing requests need a CSRF token that the session endpoint returns. A guardian
proves they are the guardian by giving the admission number and their phone number, which the server compares as a
keyed hash; failures return one message, are rate limited per admission number, and never reveal which part was wrong.

**Consequences.** A six-digit PIN is a weak secret by itself; lockout and the session lifetime carry the load, and the
README says so. A phone number is a weak second factor for a guardian. That is assumption A4.

## ADR-09: Terms: open, close, carry forward

**Decision.** A term is `upcoming`, `open` or `closed`. Closing needs a next term and an approver. It freezes the
closed term (every write that touches its lines is refused), writes a closing summary row, creates a carried-forward
arrears line in the next term for each child with a balance (recording the carry on the old line so its balance is
zero), applies any credit to those lines, and opens the next term. Payments confirmed after the close are allocated to
open-term lines, which includes the carried arrears.

## ADR-10: UI

**Decision.** React 19 with a small hash router, plain CSS from one tokens file, system fonts only, no component
library. All copy lives in `src/web/strings.ts`. React is justified by the amount of form state and table rendering;
the next candidate was a hand-rolled DOM layer, which would have cost more code than React does bytes. Routes are
loaded lazily so the shell stays small.

## ADR-11: Test tooling

**Decision.** Node's built-in test runner with native type stripping (so the code is written in erasable TypeScript: no
enums, no parameter properties, explicit `.ts` imports), Node's own coverage report with 90 % thresholds, `fast-check` for
properties, Playwright for browsers. No test framework beyond that. A coverage tool and Lighthouse were first added as dependencies
and removed: together they brought 33 audit findings and a non-permissive licence into the tree. Lighthouse is now fetched by `npx` at
a pinned version when `npm run lighthouse` is run.

## ADR-12: Load the database engine only when a view needs it

**Context.** SQLite as WebAssembly is 329 KB gzipped. The budget for a first load is 300 KB, and Lighthouse scores the first view.

**Options.** (a) Load everything up front. (b) Split the engine and start it when the office or a parent page is opened. (c) Replace
SQLite with something smaller and lose the real storage engine.

**Decision.** (b). The home page and the guide are plain pages (about 90 KB). The two sign-in forms draw at once and start the runtime
in the background; their submit waits for it. Any other office or parent view shows what is happening until the runtime is up.
Pointing at the entrance buttons downloads the runtime script ahead of the click. The service worker is registered after the first
interaction (or 15 seconds), so the offline copy does not compete with the first view.

**Consequences.** Landing page: 90 KB, Lighthouse 100 across the board. App views still cost 488 KB on first load (the budget is
**not met** for them; recorded in `docs/ACCEPTANCE.md`). Seeding yields to the browser every few steps so starting up does not freeze
the page.

## ADR-13: The mock gateway's cap and the guided path

**Context.** The brief's guided path pays KES 3,500 by mock prompt. The owner's mock gateway caps a publishable-key payment at
KES 1,000, and the standard says to handle over-cap amounts honestly.

**Decision.** The mock gateway stays the default. An amount over the cap is explained next to the field with the allowed amount as a
button, and an **offline simulator** (same interface, same states, no cap, no network) is offered for larger amounts and when the
gateway is unreachable. The guided path therefore uses KES 1,000 on the mock gateway and says how to pay more. This is a deviation
from the brief, listed in `docs/ACCEPTANCE.md`.

## ADR-14: Receipts keep a snapshot, without names

**Decision.** A receipt row stores what it covered (ids, terms, fee heads, amounts, the balance after) as JSON, written in the same
transaction as the allocations. Names are read live at display time. This keeps the receipt exact (a balance "as it was") while letting
a child be anonymised later without editing an immutable row.

## What I would change with more time

1. **Make the daily statement import a server job.** The browser-only import means a bursar must open the page to
   reconcile; a Worker with a scheduled trigger reading the statement email or the Daraja transaction status would
   remove the manual step, and would be Pattern B with D1 (the same services run unchanged).
2. **Replace the PIN with a passkey or a device-bound login** for staff. Six digits stretched by scrypt is
   acceptable for a demo and not for a school's accounts.
3. **Split journal accounts by fee head** so income by head is a ledger query, not an application report.
4. **Per-line instalment plans and due dates.** The model has terms and balances, not due dates inside a term.
5. **Kiswahili.** The strings module is ready; the translation is not done and I would not machine-translate money
   copy.
6. **A real second tab story** (a shared worker owning the database) instead of "use the first tab".
