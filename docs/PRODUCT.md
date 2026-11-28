# Product definition: Ada Fees

Not legal advice. Fee policy, data protection and tax questions need a qualified professional who knows the school.

## Problem

Parents pay school fees in small amounts through a paybill, often with a wrong or missing admission number in the
account field. The bursar reconciles by hand from an M-Pesa statement. The concrete failures this causes:

- A parent pays KES 3,500 on Friday and gets no receipt until the bursar has done the weekly reconciliation, so the
  child is sent home on Monday for "arrears" that were paid.
- A payment typed against `1043` instead of `1034` is credited to the wrong child, or sits unmatched on the
  statement for weeks. Nobody notices until the parent complains.
- Siblings: one guardian pays once for two children. The bursar splits it from memory.
- A bursary is agreed verbally, "knocked off" the invoice in a spreadsheet, and the total quietly stops matching the
  bank. Months later nobody can say who approved it.
- At the end of a term nobody can say exactly what was owed, so arrears are disputed.

Who loses: the bursar (days of manual work every term), the parent (disputed arrears, late receipts), the head
teacher and board (they cannot trust the numbers), and the child (sent home, or not).

## Users and context

| Persona                           | Device and setting                                                                                                           | Connectivity               | Language                                | What they need                                                                          |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------- |
| Bursar or accounts clerk          | Shared desktop or laptop in a small office, sometimes a phone on the road                                                    | Unreliable; power cuts     | English; Kiswahili for parents          | Match payments to children, resolve exceptions, issue receipts, print balance reports   |
| Approver (deputy head, treasurer) | Phone or laptop                                                                                                              | Patchy mobile data         | English                                 | Approve or reject bursaries, void a receipt, close a term, with a reason on record      |
| Head teacher or board treasurer   | Phone, read only                                                                                                             | Mobile data, often limited | English                                 | One screen: collected, outstanding, who owes most, anything stuck                       |
| Parent or guardian                | Own phone (often basic Android, sometimes shared with family), low data                                                      | Patchy; data is expensive  | English now, Kiswahili is a next step   | See the child's balance by fee head, pay by M-Pesa prompt, get a receipt without queueing |

Situation of use: the paybill number is printed on the fee structure; parents pay from anywhere, any time. The
bursar works office hours, imports the paybill statement (a CSV from the M-Pesa organisation portal) a few times a
week, and answers parents at a counter with the screen turned away from the queue.

## Jobs to be done

- Bursar: "When money arrives, put it on the right child and term without me retyping it, and tell me what I need
  to look at."
- Approver: "Let me say yes or no to a bursary and be able to show why, later."
- Head teacher: "Tell me where we stand without asking the bursar for a spreadsheet."
- Parent: "Tell me what I owe, let me pay it now, and give me proof."

## Core flows

Each flow lists the happy path and the top failure paths. Step counts are recorded in `docs/UX-REVIEW.md`.

1. **Set up** (bursar): terms, classes, fee heads, fee structure per class and term, students and guardians
   (synthetic in the demo), bursary policy.
   - Failure: structure missing for a class and term, so invoicing would produce a zero invoice. The invoice screen
     lists classes with no structure and refuses to invoice them.
2. **Invoice a term** (bursar): one invoice per student per term from the fee structure, arrears and credits
   carried forward.
   - Failure: invoicing twice. It is idempotent: a second run adds nothing.
3. **Parent pays by prompt** (parent): enter admission number and the guardian's phone, see the balance by fee head
   and term, choose an amount (and for siblings, the split), get an M-Pesa prompt, see a receipt.
   - Failures: wrong admission number or phone (same message either way, rate limited); prompt cancelled or timed
     out (nothing recorded, safe to retry); the page reloaded mid-payment (the request resumes); the gateway is
     unreachable (no payment is created, the parent is told, nothing is half-recorded); the amount is over the
     demo gateway's cap (explained, with a way to pay the permitted amount); the gateway says `needs_review`
     (a person is asked to check, the payment is never applied automatically).
4. **Paybill statement import** (bursar): load a CSV; rows with a matching admission number are applied;
   near-misses get suggestions that a person must confirm; everything else goes to the exceptions queue.
   - Failures: duplicate receipt rows (skipped and counted); the same file twice (nothing doubles); an amount with
     cents or a negative amount (exception); an unreadable file (rejected with the row and reason).
5. **Bursary or waiver** (bursar requests, approver decides): reason, amount, target fee head. It changes a
   balance only after approval, and the invoice shows it as its own line.
   - Failures: the requester approving their own request (refused); an amount larger than the balance at approval
     time (refused with the current balance).
6. **Receipts, statements, reports** (bursar, parent): gapless numbered receipts, voids as new entries, printable
   parent statement and class balance report.
7. **Term close** (approver): freeze the term, produce a closing summary, roll arrears and credits forward.
   - Failure: a payment confirmed after the term closed is still recorded, and lands on the carried-forward
     arrears, never on the frozen invoice.

## Scope

In: the flows above, three staff roles plus guardian access, an append-only journal, an audit log, simulated SMS
reminder drafts (never sent), a mock gateway by default and an opt-in Safaricom sandbox test.

## Non-goals (and why)

- **Real SMS, real money, student photos, real personal data.** This is a demonstration.
- **Refunds.** The app records that a receipt was issued in error (a void) but does not move money out. A refund is a
  decision for the school and its bank.
- **Government capitation or NEMIS reporting.** Out of scope; no claim is made about it.
- **Fee policy or legal advice.** The app enforces the arithmetic of the school's own policy; it does not say what
  a school may charge, or whether a child may be sent home.
- **Production readiness.** A real school needs its own paybill through Safaricom (Daraja go-live), a hosted
  database with backups, and its own data-protection registration. No claim is made that this is production ready.
- **Multi-school tenancy, accounting export, mobile app.** Possible later; not built.

## Assumptions and risks

All are **unvalidated**. How to validate each with real users is listed.

| #   | Assumption                                                                                                       | Validate by                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A1  | A bursar can export a paybill statement as CSV with a receipt number, time, amount and account number           | Ask three bursars for a real export (redacted) and compare columns; the importer accepts aliases     |
| A2  | Most wrong admission numbers are one or two keystrokes away from a real one                                      | Count exceptions in a real term and classify the cause                                               |
| A3  | Parents will enter the admission number and their own phone number to see a balance                              | Watch five parents do it on their own phones; measure drop-off at that step                          |
| A4  | A guardian's phone number is a reasonable second factor for read access to a balance                             | Ask the school's data-protection lead; compare with how the school already discloses balances        |
| A5  | One receipt per payment (listing each child it covered) is what parents and auditors expect                      | Show sample receipts to a parent and to a school auditor                                             |
| A6  | Oldest-arrears-first with a configurable fee-head order matches school policy                                    | Ask the bursar for the written rule; the order is configuration, not code                            |
| A7  | A school can accept "never auto-apply an uncertain match" even if it leaves more items for the bursar            | Compare the bursar's time with and without suggestions on a real statement                           |
| A8  | The gateway's mock mode behaviour is a fair stand-in for the Daraja prompt flow                                  | Compare against the Safaricom sandbox (done in a small sample, see README); a school needs Go Live   |

Risks: a school treats the demo as a finished product (mitigated by the banner and README); children's data is
mishandled if someone deploys it as is (mitigated by the privacy notes below, by synthetic data only, and by
saying plainly what a deployment owes).

## Success measures (hypotheses, not results)

- **H1.** A parent completes "see balance, pay by prompt, see receipt" in under 90 seconds, excluding the time they
  take to enter their M-Pesa PIN.
- **H2.** At least 80 % of statement rows are applied without a person, on a real statement (assumes A2).
- **H3.** The bursar resolves an exception in under 30 seconds.
- **H4.** Zero receipts are issued for a payment that was not confirmed by the gateway or a statement row.
- **H5.** Receipt numbers have no gaps over a term (checked by a query, not by trust).

Nothing here has been measured with real users.

## Regulatory and ethical notes

Not legal advice; confirm with a professional.

- **Data Protection Act, 2019 (Kenya).** A school that uses this holds children's data and is a data controller. It
  must register with the Office of the Data Protection Commissioner where required, have a lawful basis, tell
  guardians what is held and why, keep it only as long as needed, and be able to export and delete it.
- **Data minimisation in the design.** A student has an admission number, a name, a class, and two flags (boarding,
  transport) that decide which fee heads apply. No photo, no date of birth, no health or family detail, no national
  ID. A guardian has a name and a phone number. The phone number is stored as a keyed hash plus a masked copy
  (`2547****111`); the app never needs the number back, because the parent types it when they want a prompt. The
  number typed for a prompt goes to the gateway and is not stored by this app.
- **Printouts** (receipts, statements, reports) show the admission number and first name only.
- **Retention and deletion.** Financial records must be kept for the period the school's auditor and tax adviser
  require; the app does not decide that. What it does provide: deleting a guardian's phone hash and name, and
  anonymising a student (name replaced by the admission number) after the school's retention period, without
  touching the journal. The browser demo has a Reset that deletes everything it holds.
- **Consent and notice.** Real use needs guardian notice and consent text agreed with the school. The demo has none
  because it holds no real people.
- **Fair treatment.** Arrears can mean a child is sent home. The app does not recommend that. Bursaries are visible,
  approved by a second person, and reasons are recorded. Balances shown to parents are plain and itemised so they
  can query them.
- **Money messages** never use urgency or shame wording. Reminder drafts state the amount, the term, and how to
  query it.
