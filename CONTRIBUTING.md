# Contributing

Thanks for looking. This is a portfolio project, but careful changes are welcome.

## Set up

```bash
npm ci
npm run check        # format, lint, types, unit and integration tests on both SQLite engines
npm run build
npx playwright install chromium   # once; add firefox and webkit for all engines
npx playwright test               # browser tests (set ADA_ALL_ENGINES=1 for all three engines)
```

Node 22.18 or newer. Tests run TypeScript directly (type stripping), so source files use erasable syntax only: no enums, no
namespaces, no parameter properties, and `.ts` extensions on imports.

## Rules that do not bend

1. **Money is whole shillings, as integers.** No floats, no cents. Amounts come in through `src/shared/money.ts`.
2. **The ledger is append-only.** `payments`, `allocations`, `receipts`, `journal_entries`, `journal_lines` and the audit log
   reject `UPDATE` and `DELETE` in the database. A correction is a new row. Do not add a way around the triggers.
3. **Nothing uncertain is applied.** A fuzzy match is a suggestion; a person chooses. A gateway `needs_review` is never
   recorded as money.
4. **Roles are checked in the services**, not only in the routes or the UI.
5. **No real data and no secrets.** Names, phone numbers and receipts in the repo are synthetic. The only key in the page is
   the gateway's publishable demo key. The tests never call a live gateway (`tests/guard.ts` makes that fail loudly).
6. **No new runtime requests** to third parties: no CDN, fonts, analytics or embeds.
7. **Every bug fix has a test that fails without it.** Every invariant is a property test or an exhaustive table.

## Commits and pull requests

Short imperative commit messages ("Fix a rounding gap in the split"). One idea per commit. Fill in the pull request template,
and say how a money change stays safe.

## Style

Prettier and ESLint run in CI (`npm run lint`, `npm run format`). Copy lives in `src/web/strings.ts`. Plain, short
sentences; no exclamation marks; amounts as `KES 1,250`.
