# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-11-28

First release: a working demonstration.

### Added

- School set-up: terms, classes, fee heads with a configurable payment order, fee structure per class and term, students
  and guardians (synthetic).
- Term invoicing (idempotent), with paid-ahead credit applied oldest first.
- Allocation as pure functions with property tests: allocations sum to the payment, no negative balance, oldest term first,
  fee-head priority, sibling split chosen by the guardian, overpayment kept as a visible credit.
- Parent view: balance by term and fee head, pay by M-Pesa prompt through the owner's mock gateway, an offline simulator,
  and an opt-in Safaricom sandbox test behind an acknowledgement that is never remembered.
- Gateway rules: idempotency key written before the call, polling with back-off and `Retry-After`, a success is recorded
  only after the gateway says so and its amount, reference and receipt match, `needs_review` goes to a person.
- Paybill statement import with exact matching and fuzzy suggestions that are never applied on a guess; unmatched money held
  in unidentified receipts; an exceptions queue.
- Receipts (gapless, voids as new entries), parent statements and class balance reports with A5 and A4 print layouts.
- Bursaries and waivers with separation of duties; term close that freezes a term and carries arrears forward.
- Append-only ledger enforced by database triggers; hash-chained audit log; roles (bursar, approver, viewer) checked in the
  services.
- Static demo (GitHub Pages) running the real server code and SQLite in the browser, with a service worker, Reset and a
  guided path.

### Known missing

See the roadmap in the README.
