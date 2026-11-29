# UX review

A written review against the quality bar, with evidence. It was done by the builder, so it is **not independent**: the lead's
pass in a real Chrome is recorded in `docs/ACCEPTANCE.md`. Nothing here was tested with real users; the time figures are
hypotheses (see `docs/PRODUCT.md`). Screenshots are in [`docs/screenshots/`](screenshots/) (core views at nine widths, light and
dark) and [`docs/screenshots/states/`](screenshots/states/) (designed states at 390 and 1440 px).

## 1. Nielsen's ten heuristics

| #   | Heuristic                                     | Where it is met                                                                                                                                                                                                                                                                      | Where it is weak                                                                                                                   |
| --- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Visibility of system status                   | "Waiting for M-Pesa" with a step list, elapsed seconds and a live region (`payment-waiting-*.png`); "Imported" result takes focus and is announced; the one-line banner says it is a demo and its Details hold what is simulated; the overview states "Balanced" or "Does not agree" | The import has no progress for a very large file (the cap is 5,000 rows, a few hundred ms)                                         |
| 2   | Match with the real world                     | Terms, fee heads, "paybill", "admission number", "arrears", receipts as the school writes them; amounts as `KES 1,250`; dates in Nairobi time                                                                                                                                        | "Unidentified receipts" is accounting vocabulary; the page says "received, not yet matched" instead                                |
| 3   | User control and freedom                      | Every dialog closes with Escape and returns focus; "Stop waiting"; a void is a new entry; Reset demo; "Pay oldest balance first instead" leaves the split                                                                                                                            | Approving a bursary cannot be undone in the app (a void exists for receipts, not for waivers): it is a recorded decision by design |
| 4   | Consistency and standards                     | One table style, one dialog, one form pattern, one set of status words and shapes                                                                                                                                                                                                    | The setup grid saves per class row, the rest save per form                                                                         |
| 5   | Error prevention                              | Whole-shilling input only; over-cap is explained before sending; double submit is impossible (button disabled and the request key is reused); sandbox needs an acknowledgement every time; closing a term states its consequence                                                     | A valid but wrong admission number cannot be caught (documented limit)                                                             |
| 6   | Recognition over recall                       | Suggestions are buttons that name the child, class and reason; sample accounts fill the form; the guided path lists every step with links                                                                                                                                            | The To-check search needs two characters typed                                                                                     |
| 7   | Flexibility and efficiency                    | Default amount prefilled; "Pay the full balance"; the whole app works by keyboard; CSV or paste for the statement                                                                                                                                                                    | No bulk "apply all suggestions" (on purpose: nothing is applied on a guess)                                                        |
| 8   | Aesthetic and minimalist design               | Ruled sections, one accent, numbers first on money screens, no decoration                                                                                                                                                                                                            | The overview has seven figures; the first (owed this term) is clearly the largest                                                  |
| 9   | Help recognise, diagnose, recover from errors | Errors name the problem and the next step, next to the field, with focus moved to it ("This gateway takes up to KES 1,000 ... or use the offline simulator")                                                                                                                         | A duplicate admission number says "already in use" but does not link to that child                                                 |
| 10  | Help and documentation                        | "Try this" guide, a "what is simulated" list, hints under every field                                                                                                                                                                                                                | No in-context help for fee-head order beyond one sentence                                                                          |

## 2. Task success: steps counted

Counted as the number of taps, key presses to submit, or typed fields, from the point named. Applies to the demo defaults.

| Flow                                      | From     | Steps                                                                                                                            | Notes                                                                                                                          |
| ----------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Parent pays by prompt                     | Home     | **7**: Check a balance and pay, admission number, phone, Show the balance, Send the prompt, (approve on the phone), Open receipt | Amount and phone are prefilled; the amount is the gateway's limit if more is owed. Hypothesis H1: under 90 s excluding the PIN |
| Parent pays for two children, split       | Balance  | 5 more: tick split, two amounts, Send                                                                                            |                                                                                                                                |
| Bursar imports and fixes one wrong number | Overview | **6**: Statement imports, load file, Import, Go to To check, Choose 1058, Apply and issue a receipt                              | Each further exception is 2 (choose, apply). Hypothesis H3: under 30 s each                                                    |
| Bursary requested and approved            | Overview | **11**: Students, search, open child, amount, reason, Send; sign out, sign in as approver, Bursaries, Approve, confirm           | The approver half is 5 on its own                                                                                              |
| Print a receipt                           | Overview | **3**: Payments, open receipt, Print                                                                                             |                                                                                                                                |
| Close the term                            | Overview | **3**: Terms, Close this term, Close the term                                                                                    | After the invoice step the bursar did earlier                                                                                  |
| Print the class balance report            | Overview | **3**: Reports, (class is preselected), Print                                                                                    |                                                                                                                                |

## 3. States

Every state below is designed and screenshotted (`states/<name>-<width>-<scheme>.png`).

| State                   | Screenshot                                          | Notes                                                                                 |
| ----------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| First use               | `home-*.png`, `states/form-errors-*`                | Home explains the product and the guided path                                         |
| Loading                 | `states/loading-*`                                  | "Setting up the sample school ... about 400 KB, once", with a spinner and live region |
| Empty                   | `states/empty-to-check-*`                           | "Nothing to check."                                                                   |
| Error (form)            | `states/form-errors-*`, `office-form-error-*`       | Message beside the field, focus on it                                                 |
| Error (details wrong)   | `states/wrong-details-*`                            | One message whichever part was wrong                                                  |
| Offline                 | `states/offline-*`                                  | A bar: the demo keeps working; mock prompts need a connection                         |
| Success                 | `parent-paid-*`                                     | Receipt link; "Payment received"                                                      |
| Partial                 | `states/import-partial-*`                           | 3 applied, 2 duplicate, 4 held, 1 unreadable                                          |
| Needs a person          | `states/payment-needs-review-*`                     | Nothing added to the balance                                                          |
| Cancelled / waiting     | `states/payment-cancelled-*`, `payment-waiting-*`   |                                                                                       |
| Sandbox gate and result | `states/sandbox-gate-*`, `sandbox-test-succeeded-*` |                                                                                       |
| Over the gateway limit  | `states/over-cap-*`                                 | Explained next to the field                                                           |
| Long text               | `states/long-name-*`                                | A 37 + 35 character name wraps, no clipping                                           |
| Very many items         | `states/many-students-*`, `payments` list           | 48 children, 140 payments; lists beyond 200 rows say so                               |
| Zero results            | `states/no-results-*`                               | "No students match."                                                                  |
| Confirm / destructive   | `states/confirm-dialog-*`, `close-term-dialog-*`    | The consequence is stated; focus is trapped; Escape closes                            |
| Session ended           | `states/session-ended-*`                            | Plain message; idle sign-out after 15 minutes                                         |

## 4. Content design

- Short plain sentences, one voice, no exclamation marks, no filler. A scan of `src/web/strings.ts` and the docs for exclamation
  marks, "seamless", "powerful", "effortless" and emoji found none.
- Errors say what happened and what to do, beside the field. Money copy never uses urgency or shame: the reminder draft ends with
  "If this looks wrong, please contact the school office so we can check it with you" (`tests/privacy.test.ts` checks for pressure words).
- Amounts are `KES 1,250` through `Intl` (en-KE); dates are Nairobi time, written `28 Nov 2026`; figures use tabular numerals.
- All copy is in one module (`src/web/strings.ts`) so Kiswahili can be added; layouts were checked with a 200 % text size, which is
  more than the 40 % growth the standard asks for. Not translated: the quality bar does not allow machine-translated money copy.

## 5. Forms

Visible labels (no placeholders as labels); hints under the label; validation on submit with the first invalid field focused
(`focusFirstInvalid`, tested in `e2e/parent.spec.ts` and `e2e/office.spec.ts`); input preserved on error; `inputmode`, `autocomplete`,
`autocapitalize` and `enterkeyhint` set on every field (phone: `tel`; amount: `numeric`; PIN: `numeric`, `current-password`); the
sandbox phone is not prefilled and `autocomplete="off"`. We ask for nothing we do not use: a student has no date of birth, photo or
family detail.

## 6. Feedback and safety

Every action acknowledges at once (button disabled while busy, status line, live region). Irreversible actions (close term, void,
anonymise, apply an unmatched payment) use a dialog that states the consequence. Double submit is impossible. The sandbox gate is
shown every time and never remembered (`e2e/parent.spec.ts` checks the box is unticked again).

## 7. Information hierarchy

Money screens lead with the number: owed this term at the top of the overview and the parent page. The primary action is the filled
button; secondary actions are outlined or quiet. Spacing and type come from `tokens.css`.

## 8. Not template-made

| Check                                   | Result                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| No centred gradient hero                | Left-aligned, ruled sections                                                                                                    |
| No row of three identical rounded cards | Two-column ruled sections; the exception cards are the only boxed items, and differ in content                                  |
| No pill badges everywhere               | Status is a word with a small shape; the only bordered count is the menu badge                                                  |
| No emoji or dingbats                    | None                                                                                                                            |
| No soft shadow on everything            | No shadows                                                                                                                      |
| No stock icon rows                      | No icons at all                                                                                                                 |
| No purple-to-blue gradient              | One teal accent on paper; a designed dark palette                                                                               |
| A point of view                         | An accounts book: serif display for headings and figures, system text, hairline rules, tabular figures, real tables, one accent |

## 9. Accessibility and internationalisation

axe: 0 violations in 120 scans; keyboard-only walkthroughs of the parent and office flows (`e2e/keyboard.spec.ts`); contrast computed
for 62 pairs in both themes; targets 44 px; focus rings on every stop; dialogs trap focus; live regions for status. Screen readers
were **not** run (see `docs/ACCEPTANCE.md` for the owner's script).

## 10. What the review found, and what was fixed

Real defects found while building and reviewing, all fixed before release, each with a test or a recorded check:

| Found                                                                                           | Fixed by                                                                                            |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| A table caption squeezed into one word per line on a phone                                      | Block caption in stacked tables; checked in the 390 px screenshots                                  |
| The receipt's three-column table was clipped at 390 px                                          | The receipt table stacks on phones and prints as a table                                            |
| Large serif figures inside the exception cards and the receipt looked like headlines            | Compact figures inside cards and sheets                                                             |
| A `<select>` was 23 px tall in WebKit (iOS)                                                     | Custom appearance with a 44 px height; `e2e/responsive.spec.ts` on WebKit                           |
| A table that scrolls sideways was not reachable by keyboard (axe `scrollable-region-focusable`) | The wrapper becomes a labelled, focusable region only when it scrolls                               |
| At 200 % text on a 320 px screen the large "owed" figure overflowed                             | Figures wrap; `e2e/responsive.spec.ts`                                                              |
| Focus on the page heading was lost, or stolen, after errors and results                         | Focus is set by effects after the content is drawn (`focusFirstInvalid` waits for the marked field) |
| On first load, focus went to the heading and skipped the skip link                              | The first view no longer takes focus                                                                |
| A dialog let Tab leave it in some engines                                                       | An explicit Tab trap in the dialog component                                                        |
| A reload right after starting a payment lost the request                                        | Every answer waits until the database is saved; tested by reloading mid-payment                     |
| Reset could be undone by a late save                                                            | Saving is stopped and awaited before the stored copy is deleted                                     |
| A service worker cache miss for module scripts (a `Vary` header)                                | `ignoreVary` when matching; `e2e/offline.spec.ts`                                                   |

## 11. Second pair of eyes

The lead's independent pass is recorded in `docs/ACCEPTANCE.md`, section 3.
