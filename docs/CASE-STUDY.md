# Case study: Ada Fees

## Problem

A bursar in a small Kenyan school reconciles school fees by hand from an M-Pesa statement. Parents pay in small amounts, often with a
wrong or missing admission number, so receipts are late, arrears are disputed, siblings' payments get mixed up and bursaries are
applied informally. The brief was to build the system behind that work, to a quality bar that includes money safety, accessibility,
privacy (children's data) and honest reporting, as a static demo anyone can open.

## Constraints

- No real money, no real people, no real children's data; synthetic everything.
- The payment side is the owner's existing gateway (a mock of Daraja by default, the Safaricom sandbox opt-in). CI never calls it.
- A static host (GitHub Pages): no server, no headers, no secrets. The "server" had to run in the browser, yet be the real server code.
- Budgets: 150 KB gzipped shell JavaScript, 300 KB first-load transfer, Lighthouse 90 / 100 / 95 / 90, WCAG 2.2 AA, nine viewport
  widths, light and dark, print, offline.
- Three engines (Chromium, Firefox, WebKit) and no physical devices.

## Key decisions and trade-offs

The full records are in [`DECISIONS.md`](DECISIONS.md). The ones that shaped the build:

1. **Real server code in the page, behind a `Db` interface, on two SQLite drivers.** The same services and routes run under Node for
   tests and in the browser on SQLite compiled to WebAssembly. The suite runs on both, so a trigger that behaves differently on the
   two would show. Cost: 329 KB gzipped of WebAssembly, which breaks the 300 KB first-load budget for the app views.
2. **The database refuses what the rules forbid.** Append-only tables, gapless receipt numbers, entries that cannot exceed their total,
   balances that cannot go below zero, a frozen closed term and separation of duties on waivers are triggers and constraints, not
   application code. A property test then runs random sequences of real operations and checks the books afterwards.
3. **Never apply an uncertain match.** A near-miss admission number is a suggestion with a reason. Unmatched money is counted (it
   has arrived) but held in its own ledger account until a person chooses. This costs the bursar more clicks than a "best guess" and buys
   the property that no child's account is credited on a guess.
4. **A payment is money only when the gateway says so.** The request and its idempotency key are written before the call, recording is
   idempotent by payment id and by M-Pesa receipt, and a success is checked against the request (amount, reference, currency, receipt).
5. **Load the database engine only when needed.** The home page is a plain page (about 90 KB). The 490 KB of the office and parent
   views downloads when a visitor opens them, with a message, and the sign-in forms draw first.

## What went wrong, and how it was found

- **A test that could not fail.** The first version of the invariants property test passed even with a deliberately injected bug (a
  shilling lost from a credit). The journal's balance check caught the bug first and threw an `invariant` error, which the test treated
  as "a business rule refused this". It now fails on any `invariant` error. Found by mutating the code on purpose.
- **A test that touched the network.** One test file imported no helper, so the network guard was not loaded and a "tests cannot reach
  the gateway" assertion made two real `GET /v1/health` requests (unauthenticated, no payment) to the owner's gateways. Found by the
  assertion failing to fail. The guard is now preloaded for every test file (`node --import ./tests/guard.ts`).
- **A reload lost a payment.** The browser saved the database 400 ms after a change; reloading sooner lost the request. Found by a browser
  test that reloads mid-payment. Every API answer now waits for the save.
- **The wrong server on the port.** A local preview was started on a port another project was already using, and the first
  screenshots were of that other app. Found by looking at them. Every script now uses its own port and checks the page title.
- **Engines disagree.** Firefox words a blocked request differently; WebKit sizes `<select>` at 23 px and does not Tab to links. Three
  engines found three real bugs and three test assumptions.
- **Bundle and licence surprises.** Adding a test coverage tool and Lighthouse as dependencies brought in 33 audit findings and a
  non-permissive licence. Coverage now uses Node's own runner; Lighthouse is fetched by `npx` at a pinned version.

## Results (measured, not invented)

All numbers are from `docs/measurements/` and `docs/ACCEPTANCE.md`; lab numbers are labelled as such.

- 213 unit and integration tests (99 % lines, 93 % branches), 55 browser tests on three engines, axe: 0 violations in 120 scans.
- Landing page: 90 KB first load, LCP 0.9 s, CLS 0 on a mobile profile with 4x CPU and Slow 4G; Lighthouse 100 / 100 / 100 / 100.
- App views: 488 KB first load (329 KB is the SQLite engine), ready in about 4.8 s on that profile; Lighthouse 93-95 performance.
- Nothing here was measured with real users. The success measures in `PRODUCT.md` remain hypotheses.

## What I would do next

A worker that imports the statement on a schedule (the services would run unchanged on Cloudflare Workers with D1); a passkey for
staff instead of a six-digit PIN; accounts by fee head; instalment plans; and a real second-tab story. Most of all: put a real
(redacted) statement and a real fee policy in front of a bursar, because assumptions A1, A2 and A6 in `PRODUCT.md` are the ones that
decide whether this is useful.
