# Threat model

STRIDE-lite. Scope: the server code (`src/server`), the gateway client, the in-page runtime and the static host. The
demo holds synthetic data only, so the real-world impact is low; the model is written for the code as if it held real
data, because that is the claim the repository makes.

## Assets

| Asset                                                     | Why it matters                                                  |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| Ledger, allocations, receipts (the money record)          | The school's debtors and cash. Wrong entries are disputes.      |
| Children's names and admission numbers, guardians' phones | Children's data; Data Protection Act, 2019.                     |
| Staff credentials and sessions                            | Anyone who can approve a bursary or void a receipt moves money. |
| The gateway key and payment ids                           | Create prompts to real phones (sandbox).                        |
| Audit log                                                 | The proof of who did what.                                      |

## Actors

Anonymous visitor; guardian (own children only); bursar; approver; viewer; a bursar acting dishonestly (insider);
someone with a shared computer after a staff member walked away; the network (an attacker who can replay or delay a
gateway answer); the gateway itself (honest but slow, or duplicating answers).

## Abuse cases and mitigations

| #   | Abuse case                                                                     | Mitigation                                                                                                                                    | Proof                                              |
| --- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| T1  | Replayed gateway answer or double poll records the payment twice               | Unique indexes on gateway payment id and M-Pesa receipt; recording returns the existing payment                                               | `tests/gatewayFlow.test.ts`                        |
| T2  | Double submit of "pay" (double click, two tabs, retry after timeout)           | Idempotency key on every create, stored before the gateway call; one in-flight request per reference                                          | `tests/gatewayFlow.test.ts`                        |
| T3  | Two staff act on one resource (approve one waiver, resolve one exception)      | `BEGIN IMMEDIATE` transactions; second actor gets a conflict naming the state                                                                 | `tests/concurrency.test.ts`                        |
| T4  | Tampered amount: the gateway answer or a statement row says a different amount | Amount, reference and currency compared with the request before recording; mismatch becomes an exception, not a payment                       | `tests/gatewayFlow.test.ts`                        |
| T5  | Enumerating admission numbers to read balances                                 | Guardian access needs admission number and phone (keyed hash); one generic error; rate limit and lockout per admission number and per client  | `tests/guardianAuth.test.ts`                       |
| T6  | Rate-limit evasion (many admission numbers, rotating)                          | Limit per admission number **and** a global limit on failed guardian attempts per window; staff lockout per username                          | `tests/guardianAuth.test.ts`, `tests/auth.test.ts` |
| T7  | Insider: bursar approves their own bursary                                     | Requester and approver must differ, checked on the server                                                                                     | `tests/waivers.test.ts`                            |
| T8  | Insider: bursar edits or deletes a receipt, allocation or journal line         | Triggers reject `UPDATE` and `DELETE`; voids are new rows needing an approver and a reason                                                    | `tests/appendOnly.test.ts`                         |
| T9  | Insider: quietly reduce an invoice                                             | No invoice edit path; a reduction exists only as an approved waiver shown as its own line and journal entry                                   | `tests/waivers.test.ts`                            |
| T10 | Role bypass: a viewer calls a write endpoint directly                          | Role checks inside every service, not only routes; tested for every write endpoint                                                            | `tests/rbac.test.ts`                               |
| T11 | CSRF on a state-changing request                                               | SameSite=Strict cookie, plus a per-session CSRF token header required on every non-GET                                                        | `tests/auth.test.ts`                               |
| T12 | Stored XSS through a student name or a CSV cell                                | React escapes output; CSV import is parsed as data; CSP forbids inline scripts; CSV export neutralises leading `=+-@`                         | `tests/csv.test.ts`, e2e                           |
| T13 | CSV or body too large, malformed, or hostile                                   | Size limits on every body and on import (rows and bytes); allow-listed columns; per-row validation with reasons                               | `tests/statementImport.test.ts`                    |
| T14 | A late or duplicate callback after the term closed                             | Recording is by payment id; allocation only to open-term lines; closed lines are frozen                                                       | `tests/termClose.test.ts`                          |
| T15 | Guessing a payment request id to read its state                                | Request ids are random 40-bit ids and a guardian session can read only its own requests                                                       | `tests/guardianAuth.test.ts`                       |
| T16 | Unattended shared computer                                                     | 30-minute idle lock; session expires after 12 hours; sign-out clears the in-page session                                                      | `tests/auth.test.ts`                               |
| T17 | Clock set wrong (device clock hours or days off)                               | Time comes from an injected clock; sessions and lockouts use a monotonic comparison with the server clock; the UI shows the Nairobi time used | `tests/clock.test.ts`                              |
| T18 | Gateway slow, callback never arrives                                           | Request stays `pending`, ends `timed_out`; nothing recorded; retry creates a new request with a new key                                       | `tests/gatewayFlow.test.ts`                        |
| T19 | Sandbox prompt sent by accident                                                | Opt-in, acknowledgement every time, never remembered, KES 1 flat, no phone prefill; CI blocks the sandbox host                                | `e2e/gateway.spec.ts`                              |
| T20 | Browser storage blocked or full                                                | The app says so and runs in memory for the session; nothing is silently dropped                                                               | `tests/persistence.test.ts`                        |
| T21 | A secret in the repository                                                     | No secrets exist (the gateway key is the owner's public demo key, public by design); secret scan in CI; `.env*` ignored                       | CI job `secrets`                                   |
| T22 | A third party observes users (analytics, fonts, CDNs)                          | None are used; CSP `connect-src` lists only the two gateway hosts; Playwright logs every host contacted                                       | `e2e/privacy.spec.ts`                              |

## Residual risk

- **The demo has no real secrets and cannot protect a real deployment.** A static page cannot keep a secret. The
  gateway key in the page is the owner's publishable demo key, capped and rate limited by the gateway.
- **Six-digit staff PINs** are weak. Lockout and short sessions reduce, not remove, the risk.
- **Clickjacking.** A static host cannot send `X-Frame-Options` or `frame-ancestors`. A framed demo could trick a
  visitor, with synthetic data. A real deployment sets the headers listed in the README.
- **A guardian's phone number is a weak second factor** (A4 in `docs/PRODUCT.md`).
- **Browser storage is readable by anyone with the device.** The database in IndexedDB is not encrypted; Reset
  removes it.
- **Phone numbers typed for a prompt** go to the gateway (the owner's) and not to this app's storage; the gateway
  masks them in its answers.
- **sql.js and noble run in the page.** A compromised dependency is a compromised app: versions are pinned by lockfile,
  Dependabot watches them, `npm audit` is recorded.

## OWASP ASVS Level 1 (relevant items)

Filled in with the file or test that proves each item at the end of the build: see the table below.
