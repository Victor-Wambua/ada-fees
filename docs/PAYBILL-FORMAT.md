# Paybill statement format

> **Not checked against a real export.** The layout below is modelled on the general shape of an M-Pesa organisation-portal
> statement, written from memory of that shape and from the owner's other projects. No real statement was available to this
> project. Treat the importer as a documented example to adapt, and check it against your own export before relying on it.

Parsing lives in `src/domain/statement.ts` and is covered by `tests/statement.test.ts` and `tests/statementImport.test.ts`.

## What is read

A CSV with a header row, then one transaction per row. Column names are matched case-insensitively against these aliases.

| Field     | Accepted column names                                                                                      | Required | Notes                                                                                                           |
| --------- | ---------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| Receipt   | `Receipt No.`, `Receipt No`, `Receipt`, `Receipt Number`, `Code`, `Transaction Code`, `MPESA Receipt`      | yes      | 10 letters or digits. Upper-cased. **Unique**: a receipt already on the books is a duplicate.                   |
| Time      | `Completion Time`, `Completed At`, `Time`, `Date`, `Transaction Date`                                      | yes      | `2026-03-10 08:15:30`, `10/03/2026 08:15`, `10-03-2026 8:15`. Read as Nairobi time (UTC+3, no daylight saving). |
| Paid in   | `Paid In`, `Amount`, `Credit`                                                                              | yes      | Whole shillings, `"3,500.00"` is fine. Real cents (`1500.50`) are refused and raised for a person.              |
| Account   | `A/C No.`, `A/C No`, `Account`, `Account Number`, `Account No`, `Bill Ref Number`, `Bill Reference`, `Ref` | yes      | The text the payer typed.                                                                                       |
| Withdrawn | `Withdrawn`, `Debit`                                                                                       | no       | A row with money out is skipped, with a reason.                                                                 |
| Status    | `Transaction Status`, `Status`                                                                             | no       | Anything other than `Completed` is skipped, with a reason.                                                      |
| Phone     | `MSISDN`, `Phone`, `Other Party Info`, `Sender`                                                            | no       | Only a masked copy (`2547****111`) is kept. Payer names are never read into the model.                          |

Limits: 1 MB and 5,000 rows per file. Longer files are refused with a message (split by month).

## What happens to each row

| Outcome    | When                                                                                                              | What the bursar sees                                                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Applied    | The account text, ignoring case, spaces and separators, equals an active admission number                         | Applied to the child, receipt issued                                                                                                            |
| Duplicate  | The receipt is already on the books (the same file twice, or a prompt payment that also appears on the statement) | Counted, nothing written                                                                                                                        |
| To check   | The account matches no admission number                                                                           | Money is counted as **received, not yet matched** (its own ledger account); an item with close matches appears under To check; a person chooses |
| Skipped    | Money out, a status other than Completed, or nothing paid in                                                      | Listed with a reason                                                                                                                            |
| Unreadable | Bad receipt, amount with cents, bad date                                                                          | Listed with the line number and a reason, and raised as an item to check                                                                        |

A close match is only ever a suggestion. The suggestions come from edit distance (a swapped pair of digits, a missing or extra
character, a letter typed for a digit such as `O` for `0`, a school prefix or separator). They are labelled with the reason, an
"ambiguous" note when another child is equally close, and are never applied by the importer.

## What this cannot catch

A payer who types a **valid but wrong** admission number (`1043` for `1034`, when both exist) is applied to the wrong child:
the match is exact, so nothing looks wrong. The defence is the receipt the guardian receives (it names the child) and the
class report, and the void-and-reapply path for an approver. This is assumption A2 in `docs/PRODUCT.md`.

## A prompt payment appears on the statement too

An M-Pesa prompt paid to the paybill appears on the statement with the same receipt number. The importer recognises it
(duplicate) when the gateway already confirmed it. If the statement is imported first, the row is held as not yet matched
(its account text is the prompt's reference, not an admission number); when the gateway then confirms the same receipt, the
payment is allocated the way the parent chose and the item to check closes by itself.
