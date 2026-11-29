# Ada Fees

School fees paid by M-Pesa are matched to the right child, term and fee head, so a bursar sees who owes what without a spreadsheet.

**[Live demo](https://victor-wambua.github.io/ada-fees/) | [Source](https://github.com/Victor-Wambua/ada-fees) | [Case study](docs/CASE-STUDY.md)**
· [Design decisions](docs/DECISIONS.md) · [Product definition](docs/PRODUCT.md) · [Threat model](docs/THREATS.md) · [Acceptance](docs/ACCEPTANCE.md) · [UX review](docs/UX-REVIEW.md) · [Screenshots](docs/screenshots/)

| Parent pays (phone, 390 px)                                                                                    | Bursar overview (desktop, 1440 px)                                                                                | To check (phone, dark)                                                                                     |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ![The parent page on a phone: balance by fee head and the pay form](docs/screenshots/parent-pay-390-light.png) | ![The bursar overview: what is owed, by class, largest balances](docs/screenshots/office-overview-1440-light.png) | ![Unmatched money with close matches, on a phone in dark mode](docs/screenshots/office-check-390-dark.png) |

This is a demonstration. The school, the children and every payment are made up. It is not production software, gives no legal
advice, and takes no real money (see [what is real and what is simulated](#what-is-real-and-what-is-simulated)).

## What it is and who it is for

Parents pay fees in small amounts, often with a wrong or missing admission number in the paybill account field. The bursar then
reconciles by hand from a statement: receipts are late, arrears are disputed, siblings' payments get mixed up and bursaries are
applied informally. Ada Fees:

- puts each payment on the right **child, term and fee head**, oldest arrears first, with the order of fee heads set by the school;
- lets a **parent** see the balance by fee head and **pay by M-Pesa prompt**, one payment split across siblings if they choose;
- imports the **paybill statement**: an exact admission number is applied, a near miss becomes a suggestion that a person must
  confirm, and nothing else is guessed;
- issues **gapless numbered receipts** (voids are new entries), a printable parent statement and a class balance report;
- records **bursaries** that need a second person, and **closes a term** by freezing it and carrying arrears forward.

Users: the bursar (shared office computer), the deputy head who approves, the board treasurer who reads a summary on a phone,
and the parent on a basic phone. Full personas, flows, non-goals and assumptions are in [`docs/PRODUCT.md`](docs/PRODUCT.md).

## How it works

Pattern A: the real server code runs in the browser. The page you open is the whole product; there is no hosting to break and no
shared database to damage. The same `src/server` code runs on Node (the test suite does exactly that).

```
 Browser tab (GitHub Pages: static files only)
 ┌────────────────────────────────────────────────────────────────────────────────────┐
 │  React UI (src/web)           hash routes, strings in one module, print stylesheets │
 │      │ fetch('<base>api/...')                                                       │
 │      ▼                                                                              │
 │  fetch adapter ──► Hono app (src/server/http) ──► services (src/server/services)    │
 │  (cookie jar)            roles checked in every service   ──► Db interface          │
 │                                                              │                      │
 │  domain (src/domain): allocation, fuzzy match, statement      ▼                      │
 │  parser. Pure functions, property-tested        SQLite as WebAssembly (sql.js)       │
 │                                                  schema + triggers enforce the money │
 │                                                  rules; bytes saved to IndexedDB     │
 │      │                                                                              │
 │      └─ gateway client ──► (only when a parent pays) the owner's M-Pesa gateway:     │
 │                            mock Daraja by default, Safaricom sandbox opt-in          │
 └────────────────────────────────────────────────────────────────────────────────────┘
```

The main flow, a parent pays by prompt:

1. Parent gives admission number and phone (checked together, one generic error, rate limited). The server returns only their
   own children.
2. They choose an amount (and a split across siblings, or oldest balance first). The server **writes the payment request and its
   idempotency key before calling the gateway**, then asks the gateway for a prompt. The reference is a short opaque id
   (`AF` and eight characters), never a child's name.
3. The page polls about every 1.5 seconds (slower later, paused while the tab is hidden); the server asks the gateway no more
   often than its minimum gap and honours `Retry-After`.
4. **Only when the gateway says `succeeded`**, and its amount, reference, currency and M-Pesa receipt match the request, the
   payment is recorded: one transaction writes the payment, the allocations, a balanced journal entry and a gapless receipt.
   `needs_review` and any mismatch go to a person and are never applied.
5. Recording is idempotent by gateway payment id **and** by M-Pesa receipt, so a replay, a reload, two tabs or the same money
   arriving later on the statement cannot be counted twice.

Money rules, each enforced in the database where SQLite allows and tested ([`docs/DECISIONS.md`](docs/DECISIONS.md)): whole
shillings only; an append-only journal and receipts (triggers refuse `UPDATE` and `DELETE`); an entry cannot exceed its declared
total; a balance and a credit cannot go below zero; a closed term is frozen; a waiver is decided once and not by the person who
asked.

## Run it

Needs Node 22.18 or newer.

```bash
npm ci
npm run dev          # the demo at http://localhost:5173 with live reload
npm run build && npm run preview   # the production build at http://localhost:4817
```

## Tests

```bash
npm run check        # format, lint, types, then the unit and integration suite on node:sqlite and on sql.js
npm run coverage     # the same suite with 90 % line and branch thresholds
npx playwright install chromium firefox webkit     # once
npm run build && ADA_ALL_ENGINES=1 npx playwright test    # browser tests on three engines
npm run axe          # axe on every view at 320 and 1440 px, light and dark
npm run contrast     # computed contrast for every colour pair
npm run perf         # lab performance on a mobile profile
npm run lighthouse   # Lighthouse (fetched by npx at a pinned version)
npm run screenshots  # regenerate docs/screenshots
```

`CHROME_PATH` may point at a Chrome for Testing build when Playwright's own build does not match. The tests never call a live
gateway: `tests/guard.ts` makes any real network call fail, and the browser tests answer the two gateway hosts from a fake and abort
every other off-site request ([`e2e/support/gateway.ts`](e2e/support/gateway.ts)).

## What is verified and what is not

Full evidence per criterion is in [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md). The short version:

| Claim                                                                                                                                                                                                          | Evidence                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 213 unit and integration tests pass on **two SQLite engines** (node:sqlite and sql.js)                                                                                                                         | `npm run check`; CI                                                                                                                                                                 |
| Domain logic coverage 99 % lines, 93 % branches over `src/domain`, `src/server`, `src/shared`                                                                                                                  | `npm run coverage`: [`docs/measurements/COVERAGE.txt`](docs/measurements/COVERAGE.txt)                                                                                              |
| Money invariants hold after random sequences of real operations                                                                                                                                                | `tests/invariants.test.ts` (property test: allocations sum to payments, balances never negative, receipts gapless, journal balanced and agrees with the tables, audit chain intact) |
| 58 browser tests pass on Chromium, 52 on Firefox and 51 on WebKit (the rest are skipped by design: PDF printing is Chromium-only, offline reload in Firefox, Tab to links in Safari, forced colours in WebKit) | CI; [`e2e/`](e2e/)                                                                                                                                                                  |
| axe: 0 violations of any level in 120 scans (30 views x 2 widths x 2 themes)                                                                                                                                   | [`docs/measurements/AXE.md`](docs/measurements/AXE.md)                                                                                                                              |
| 62 colour pairs meet WCAG contrast in both themes (lowest 3.19 for UI parts, 4.5 for text)                                                                                                                     | [`docs/measurements/CONTRAST.md`](docs/measurements/CONTRAST.md)                                                                                                                    |
| No horizontal scroll at 320, 360, 390, 412, 768, 1024, 1280, 1440, 1920 px; 44 px targets; 200 % zoom and text; orientation change                                                                             | `e2e/responsive.spec.ts`                                                                                                                                                            |
| Print layouts: receipt A5, statement A4, class report A4 landscape                                                                                                                                             | `e2e/print.spec.ts`, [`docs/screenshots/print/`](docs/screenshots/print/)                                                                                                           |
| Works offline after one visit; shows "new version ready" bar                                                                                                                                                   | `e2e/offline.spec.ts`                                                                                                                                                               |
| Performance and Lighthouse numbers                                                                                                                                                                             | [`docs/measurements/PERF-live.md`](docs/measurements/PERF-live.md), [`LIGHTHOUSE-live.md`](docs/measurements/LIGHTHOUSE-live.md) (local runs beside them)                           |
| 0 known vulnerabilities; permissive licences; secret scan clean                                                                                                                                                | [`AUDIT.txt`](docs/measurements/AUDIT.txt), [`LICENSES.md`](docs/measurements/LICENSES.md), CI                                                                                      |

**Not verified:**

- **Physical devices** (real Android phone, iPhone, tablet): none were available to the builder. The owner's checklist is in
  `docs/ACCEPTANCE.md`.
- **Screen readers** (VoiceOver, TalkBack, NVDA): not run. axe and a keyboard-only walkthrough were. A short script for the owner is in
  `docs/ACCEPTANCE.md`.
- **Samsung Internet and older Android WebViews**: reasoned from the engine tests only.
- **Real Safaricom behaviour.** The default is the owner's mock gateway. Two KES 1 sandbox payments have been completed with a PIN (a
  small sample, by the owner, on the gateway directly and through another project); this project has not sent a sandbox payment.
  Whether approving a sandbox prompt debits a real wallet has **not** been checked.
- **The paybill statement layout** is modelled, not copied from a real export ([`docs/PAYBILL-FORMAT.md`](docs/PAYBILL-FORMAT.md)).
- **Real users.** Nothing here was validated with a bursar, a parent or a school. Every success measure in `docs/PRODUCT.md` is a hypothesis.

## What is real and what is simulated

| Real                                                                                                              | Simulated                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The server code, SQLite, the ledger, the allocation rules, roles, the audit log, receipts                         | The school, the children, the guardians, every name, phone number and receipt    |
| The gateway contract: idempotency keys, polling, "a payment is only recorded after the gateway says it succeeded" | The Daraja side of the default gateway (a mock). The Safaricom sandbox is opt-in |
| Hashing, sessions, CSRF, rate limits, lockout                                                                     | The SMS reminders: drafts to read, nothing is sent                               |

## Failure modes

What happens, and the test that proves it. "Browser" means `e2e/`; everything else is `tests/`.

| Situation                                                            | What happens                                                                                                                                                | Proof                                                                                 |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The network drops before the prompt is sent                          | Nothing is charged; the request stays on file with its key; **Try again** re-sends the same key, so the gateway replays rather than sending a second prompt | `gatewayFlow.test.ts` (dropped connection, lost answer); browser: "cannot be reached" |
| The gateway is slow, or the answer is lost after it made the payment | A retry with the same key returns the same payment; polling continues; after the window the request ends "no answer", nothing recorded                      | `gatewayFlow.test.ts`                                                                 |
| The callback never arrives                                           | Gateway ends `timed_out`; nothing recorded; a retry is a new request with a new key                                                                         | `gatewayFlow.test.ts`                                                                 |
| The callback arrives twice                                           | One payment, one receipt, one journal entry                                                                                                                 | `gatewayFlow.test.ts` (duplicate callback, concurrent)                                |
| It arrives late, after the term closed                               | Recorded on the carried-forward arrears, never on the frozen invoice                                                                                        | `gatewayFlow.test.ts`, `termClose.test.ts`                                            |
| The gateway says `needs_review`                                      | Never recorded; an item for a person; resolved through the statement                                                                                        | `gatewayFlow.test.ts`; browser: needs review                                          |
| The success does not match (amount, reference, currency, no receipt) | Not money: an item for a person                                                                                                                             | `gatewayFlow.test.ts`                                                                 |
| The page reloads mid-payment                                         | The request is saved before the answer is shown; the page finds it and carries on                                                                           | browser: reload in the middle of a payment                                            |
| Two staff act on one item (approve a bursary, resolve an exception)  | One wins; the other is told it was already decided                                                                                                          | `waivers.test.ts`, `concurrency.test.ts`                                              |
| Two payments race for one balance                                    | The second spills into a visible credit; nothing goes below zero                                                                                            | `concurrency.test.ts`                                                                 |
| A wrong admission number on the statement                            | Held as received-not-matched with suggestions; a person chooses; never applied on a guess                                                                   | `statementImport.test.ts`, `fuzzy.test.ts`; browser: import                           |
| The same statement is imported twice, or a prompt also appears on it | Duplicates counted, nothing doubled                                                                                                                         | `statementImport.test.ts`, `gatewayFlow.test.ts`                                      |
| Overpayment                                                          | Visible credit, applied to the next invoice                                                                                                                 | `payments.test.ts`, `termClose.test.ts`                                               |
| A sibling split                                                      | The guardian's amounts are exact; excess stays on that child as credit                                                                                      | `allocation.test.ts`, `gatewayFlow.test.ts`                                           |
| Browser storage is blocked or full                                   | The demo says so and runs from memory; nothing is silently dropped                                                                                          | `persistence.test.ts`                                                                 |
| A second tab opens the demo                                          | It is told to use the first, or take over (Web Locks)                                                                                                       | `src/web/runtime/lock.ts`                                                             |
| The device clock is wrong                                            | The injected clock drives everything; numbering, sign-in and the books are unaffected                                                                       | `clock.test.ts`                                                                       |
| A record is edited or deleted behind the app                         | The database refuses; the audit chain would break                                                                                                           | `appendOnly.test.ts`                                                                  |
| The statement has cents, a bad date or is too large                  | Reported with its line and reason; nothing dropped                                                                                                          | `statement.test.ts`                                                                   |

## Limits and non-goals

No real SMS, real money, student photos, real personal data, refunds, government capitation reporting, legal or fee-policy advice,
or production readiness. A real school needs its own paybill (Daraja Go Live), a hosted database with backups and its Data
Protection Act, 2019 obligations ([`docs/PRODUCT.md`](docs/PRODUCT.md)). Known limits of this build:

- The static demo holds one browser's data; two devices never share state.
- A payer who types a valid but wrong admission number is applied to the wrong child (nothing looks wrong to the matcher).
- A void is refused once a payment's term has closed or its credit has been used; the fix is then an approver's decision.
- The first visit to the office or parent pages downloads about 490 KB gzipped, almost all of it SQLite as WebAssembly (329 KB).

## Security headers

A real deployment sends the headers in [`src/server/http/app.ts`](src/server/http/app.ts): a strict CSP (scripts from self only, no
inline), HSTS, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, a closed `Permissions-Policy`, `X-Frame-Options: DENY`,
`Cache-Control: no-store`, and `HttpOnly; Secure; SameSite=Strict` cookies. GitHub Pages cannot send headers, so the static build
carries an equivalent CSP in a meta tag; it cannot send frame protection (see the residual risks in
[`docs/THREATS.md`](docs/THREATS.md)).

## Roadmap

Kiswahili (the strings module is ready; the translation is not done and will not be machine-made), instalment plans with due dates,
accounts by fee head, a worker that imports the statement on a schedule, a passkey for staff, a shared worker so two tabs can
share one database. See "what I would change with more time" in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Licence

MIT. See [`LICENSE`](LICENSE). Dependency licences are listed in [`docs/measurements/LICENSES.md`](docs/measurements/LICENSES.md).
