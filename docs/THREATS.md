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

Version 4.0.3 numbering. "Proof" is the test or file that shows the item holds. Items about server infrastructure that a static
demo does not have (TLS configuration, server hardening) are listed as not applicable, not skipped.

| ASVS           | Requirement (short)                                            | Status                           | Proof                                                                                                                                                                        |
| -------------- | -------------------------------------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1.1          | Passwords at least 12 characters                               | Deviation                        | Staff use a six-digit PIN stretched by scrypt, with lockout and short sessions. The weakness is stated in ADR-08 and in "Residual risk" above. `tests/auth.test.ts`          |
| 2.1.2, 2.1.7   | Long passwords allowed; breached passwords refused             | Not applicable                   | PIN, not password                                                                                                                                                            |
| 2.2.1          | Anti-automation: limits on failed attempts                     | Met                              | Lockout ladder 1, 2, 4 ... minutes after five wrong PINs: `tests/auth.test.ts`. Guardian limits per admission number and per client: `tests/guardianAuth.test.ts`            |
| 2.2.2, 2.2.3   | No weak authenticators (SMS)                                   | Met                              | None used                                                                                                                                                                    |
| 2.4.1          | Credentials stored with an approved slow hash, salted          | Met                              | scrypt N=16384, r=8, p=1, 16-byte salt: `src/server/crypto.ts`, pinned in `tests/auth.test.ts`                                                                               |
| 2.5.4, 2.5.5   | No default accounts in a real deployment                       | Deviation                        | The demo shows sample PINs on purpose. A real deployment creates its own users; the seed is demo-only (`src/server/seed.ts`)                                                 |
| 2.7.x, 2.8.x   | Out-of-band and OTP verifiers                                  | Not applicable                   | Not used                                                                                                                                                                     |
| 3.2.1          | New session token on sign-in                                   | Met                              | A fresh 128-bit token per sign-in: `tests/auth.test.ts`                                                                                                                      |
| 3.2.3          | Token stored only hashed server-side                           | Met                              | `tests/auth.test.ts` ("the token is stored only as a hash")                                                                                                                  |
| 3.3.1, 3.3.2   | Logout invalidates the session; idle and absolute timeouts     | Met                              | 30 minutes idle, 12 hours absolute (guardian 15 minutes and 1 hour): `tests/auth.test.ts`, `e2e/office.spec.ts`                                                              |
| 3.4.1-3.4.3    | Cookies Secure, HttpOnly, SameSite                             | Met                              | `tests/auth.test.ts` ("the real cookie mode")                                                                                                                                |
| 3.4.5          | Cookie path/prefix                                             | Partial                          | Path `/`; no `__Host-` prefix because the demo is under a sub-path                                                                                                           |
| 4.1.1          | Access control enforced on a trusted service layer             | Met                              | Role checks are inside every service: `tests/rbac.test.ts` calls every endpoint as every role                                                                                |
| 4.1.2, 4.1.3   | Least privilege; no direct object reference exposure           | Met                              | Guardians read only their own children and receipts: `tests/guardianAuth.test.ts`, `tests/payments.test.ts`                                                                  |
| 4.2.1          | IDOR on records                                                | Met                              | Payment requests are scoped to the guardian: `tests/gatewayFlow.test.ts`                                                                                                     |
| 4.2.2          | CSRF protection                                                | Met                              | Custom header and per-session token on every change: `tests/auth.test.ts`                                                                                                    |
| 5.1.1          | HTTP parameter pollution / mass assignment guarded             | Met                              | Each route reads named fields only; services validate: `tests/setup.test.ts`                                                                                                 |
| 5.1.3          | Server-side validation against an allow-list                   | Met                              | Whole shillings, enumerations, lengths: `tests/moneyTime.test.ts`, `tests/setup.test.ts`                                                                                     |
| 5.1.4          | Structured data validated                                      | Met                              | Statement parser with reasons: `tests/statement.test.ts`                                                                                                                     |
| 5.2.x          | Sanitisation and output encoding                               | Met                              | React escapes output; no `dangerouslySetInnerHTML` anywhere (`grep` in `src/web`); CSV export neutralises formulas: `tests/http.test.ts`                                     |
| 5.3.x          | Output encoding, injection                                     | Met                              | Parameterised queries only (`src/server/db/*`, every call passes values separately); no string-built SQL from input                                                          |
| 5.3.6          | SQL injection                                                  | Met                              | Same; the only interpolated SQL fragments are fixed constants                                                                                                                |
| 7.1.1, 7.1.2   | No credentials or personal data in logs                        | Met                              | One structured line per request with no names, bodies or phone numbers: `tests/http.test.ts`                                                                                 |
| 7.4.1          | Generic error messages, no stack traces                        | Met                              | `tests/http.test.ts` ("an unexpected failure returns a plain message")                                                                                                       |
| 8.1.x, 8.3.x   | Data protection: minimise, no sensitive data in URLs           | Met                              | No personal data in URLs or query strings (ids only); `tests/privacy.test.ts` (no full phone number anywhere; schema holds nothing beyond fee needs)                         |
| 8.2.x          | Client-side data protection                                    | Partial                          | Browser storage holds the demo database unencrypted (residual risk above); Reset deletes it; `Cache-Control: no-store` on API answers                                        |
| 9.1.x          | TLS                                                            | Not applicable here              | The static host (GitHub Pages) serves HTTPS; a real deployment sets HSTS (header listed in `src/server/http/app.ts`)                                                         |
| 10.2.x         | No malicious code; no unneeded third-party calls               | Met                              | No third-party requests at runtime: `e2e/support/fixtures.ts` fails any test whose page contacts another host; `docs/measurements/hosts.txt`                                 |
| 11.1.x         | Business logic: sequential steps, limits, no double processing | Met                              | Idempotency keys, idempotent recording, one in-flight request per reference, term freeze: `tests/gatewayFlow.test.ts`, `tests/termClose.test.ts`, `tests/invariants.test.ts` |
| 11.1.4         | Anti-automation on business functions                          | Met                              | Gateway poll gap and Retry-After: `tests/gatewayFlow.test.ts`; guardian limits                                                                                               |
| 12.x           | File handling                                                  | Met                              | CSV only, 1 MB and 5,000 rows, parsed as data: `tests/statement.test.ts`                                                                                                     |
| 13.1.x, 13.2.x | API and web service security                                   | Met                              | JSON only, size limits, method restrictions, error shapes: `tests/http.test.ts`                                                                                              |
| 14.1.x         | Build and deploy: reproducible, no unneeded features           | Met                              | Lockfile, `npm ci`, CI, dry-run: `.github/workflows/ci.yml`                                                                                                                  |
| 14.2.1         | Components up to date, no known vulnerabilities                | Met                              | `npm audit` 0 vulnerabilities, Dependabot: `docs/measurements/AUDIT.txt`                                                                                                     |
| 14.3.x         | Unintended disclosure (debug, source maps, directory listing)  | Met                              | Production build has no source maps or debug routes                                                                                                                          |
| 14.4.x         | HTTP security headers                                          | Met (real host) / Partial (demo) | Headers in `src/server/http/app.ts`, tested in `tests/http.test.ts`; the static demo carries a CSP in a meta tag, cannot send `X-Frame-Options`                              |
| 14.5.x         | Validate HTTP request headers                                  | Met                              | Requests without the app header are refused: `tests/auth.test.ts`                                                                                                            |
