# API

The server is a Hono app (`src/server/http/app.ts`). In the browser demo it answers `fetch('<base>api/...')` from inside the page; the
same code runs on Node (`createServer` in `src/server/bootstrap.ts`). JSON in and out. The examples below were produced by
`npm run api-doc`, which runs the app on the demo seed and pastes the real answers. Times are UTC milliseconds; dates are
Nairobi `YYYY-MM-DD`; amounts are whole shillings (integers).

## Conventions

- Success: `{ "data": ... }`. Failure: `{ "error": { "code", "message", "field"? } }` with the status below.
- Every state-changing request (anything but `GET`) must send `X-Requested-With: ada-fees` and the session's `X-CSRF-Token`
  (returned by the sign-in call). The session is a cookie (`HttpOnly; Secure; SameSite=Strict` on a real host; the demo carries it
  in a header pair because a script cannot read `Set-Cookie`).
- Request bodies are limited to 1.1 MB. A longer one is `413`.
- Error codes: `validation` 422, `unauthenticated` 401, `forbidden` 403, `not_found` 404, `conflict` 409, `term_closed` 409,
  `rate_limited` 429 (with `Retry-After`), `locked` 423, `gateway_unreachable` 502, `too_large` 413, `invariant` 500.
- Every response carries `X-Request-Id` and the security headers listed in the README.

## Endpoints

Roles: **B** bursar, **A** approver, **V** viewer (read only). Guardian endpoints use a separate guardian session.

| Method and path                                                                                                                        | Who       | What                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------------------------------------------- |
| `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/session`                                                               | all staff | Sign in with username and six-digit PIN                        |
| `GET /api/dashboard`, `GET /api/counts`                                                                                                | B A V     | Figures, by class, top arrears, channel mix, ledger check      |
| `GET /api/structure`                                                                                                                   | B A V     | Terms, classes, fee heads, fee structure                       |
| `GET /api/students`, `GET /api/students/:id`                                                                                           | B A V     | List (filters: `q`, `classId`, `owing`) and one child's ledger |
| `GET /api/payments`, `GET /api/receipts/:n`                                                                                            | B A V     | Payments and one receipt                                       |
| `GET /api/exceptions`, `GET /api/imports`, `GET /api/imports/:id/rows`                                                                 | B A V     | Items to check and past imports                                |
| `GET /api/waivers`                                                                                                                     | B A V     | Bursary and waiver requests                                    |
| `GET /api/reports/class/:classId` (`/csv`)                                                                                             | B A V     | Class balance report; `?term=`                                 |
| `GET /api/terms/:id/summary`                                                                                                           | B A V     | Closing summary of a closed term                               |
| `GET /api/reminders`                                                                                                                   | B A       | SMS reminder drafts (nothing is sent)                          |
| `GET /api/audit`, `GET /api/students/:id/export`                                                                                       | A         | Activity log; everything held about a child                    |
| `GET /api/ledger/verify`                                                                                                               | B A V     | Re-derives the books and compares                              |
| `POST /api/terms`, `POST /api/classes`, `POST /api/fee-heads`, `PUT /api/fee-heads/:id/priority`, `PUT /api/fees`                      | B         | Set-up                                                         |
| `POST /api/students`, `POST /api/guardians`, `POST /api/students/:id/left`                                                             | B         | Students and guardians                                         |
| `POST /api/terms/:id/invoice`                                                                                                          | B         | Invoice the open term (idempotent)                             |
| `POST /api/imports`                                                                                                                    | B         | Import a statement CSV                                         |
| `POST /api/exceptions/:id/resolve`, `/park`, `/dismiss`                                                                                | B         | Deal with an item                                              |
| `POST /api/waivers`                                                                                                                    | B         | Request a bursary or waiver                                    |
| `POST /api/waivers/:id/decision`                                                                                                       | A         | Approve or reject (not your own request)                       |
| `POST /api/receipts/:n/void`                                                                                                           | A         | Void a receipt (a new entry; reason required)                  |
| `POST /api/terms/:id/close`                                                                                                            | A         | Close the term                                                 |
| `POST /api/guardians/:id/erase`, `POST /api/students/:id/anonymise`                                                                    | A         | Privacy tools                                                  |
| `POST /api/guardian/login`, `POST /api/guardian/logout`, `GET /api/guardian/session`                                                   | guardian  | Admission number and phone                                     |
| `GET /api/guardian/overview`                                                                                                           | guardian  | Own children's ledgers                                         |
| `POST /api/guardian/payments`, `GET /api/guardian/payments`, `GET /api/guardian/payments/:id`, `POST /api/guardian/payments/:id/retry` | guardian  | Start, list, poll and retry a prompt                           |
| `GET /api/guardian/receipts/:n`                                                                                                        | guardian  | A receipt that touched one's own child                         |

Every role check happens inside the service that does the work, so calling an endpoint directly cannot skip it. The browser tests
and `tests/rbac.test.ts` call every endpoint above as every role.

## Examples (run, not written)

### Sign in (staff)

```
POST /api/auth/login
{"username":"bursar","pin":"******"}
```

HTTP 200

```json
{
  "data": {
    "user": {
      "kind": "staff",
      "id": 1,
      "name": "Grace W.",
      "role": "bursar"
    },
    "csrf": "<token>"
  }
}
```

### Read the overview

```
GET /api/dashboard
```

HTTP 200

```json
{
  "data": {
    "term": {
      "id": 2,
      "name": "Term 2",
      "startsOn": "2026-10-19",
      "endsOn": "2026-12-18"
    },
    "asOf": "2026-11-28",
    "collected": {
      "today": 11500,
      "week": 12500,
      "term": 900000
    },
    "invoiced": 1765000,
    "outstanding": 865000,
    "creditHeld": 0,
    "unidentified": 0,
    "byClass": [
      {
        "classId": 1,
        "className": "Form 1",
        "students": 12,
        "invoiced": 383400,
        "paid": 187300,
        "waived": 0,
        "outstanding": 196100
      },
      {
        "classId": 2,
        "className": "Form 2",
        "students": 12,
        "invoiced": 387000,
        "paid": 215700,
        "waived": 0,
        "outstanding": 171300
      },
      "... 2 more"
    ],
    "topArrears": [
      {
        "studentId": 1,
        "admission": "1021",
        "firstName": "Wanjiru",
        "className": "Form 4",
        "owed": 74500
      },
      {
        "studentId": 46,
        "admission": "1066",
        "firstName": "Juma",
        "className": "Form 1",
        "owed": 46200
      },
      "... 3 more"
    ],
    "channels": [
      {
        "channel": "paybill",
        "count": 72,
        "amount": 904400
      },
      {
        "channel": "prompt",
        "count": 74,
        "amount": 1047600
      }
    ],
    "exceptionsOpen": 0,
    "waiversPending": 1,
    "ledger": {
      "sound": true,
      "report": {
        "balanced": true,
        "debit": 4782100,
        "credit": 4782100,
        "unbalancedEntries": [],
        "receivableMatchesLines": true,
        "creditsMatchPool": true,
        "cashMatchesPayments": true,
        "suspenseMatchesUnidentified": true,
        "accounts": [
          {
            "code": "1000",
            "name": "M-Pesa clearing",
            "type": "asset",
            "balance": 1952000
          },
          {
            "code": "1100",
            "name": "Fees receivable",
            "type": "asset",
            "balance": 865000
          },
          "... 4 more"
        ]
      }
    }
  }
}
```

### Import a paybill statement

```
POST /api/imports
{"filename":"sample-statement.csv","text":"Receipt No.,Completion Time,..."}
```

HTTP 201

```json
{
  "data": {
    "importId": 1,
    "rows": 12,
    "applied": 3,
    "duplicate": 2,
    "exception": 4,
    "skipped": 2,
    "invalid": 1
  }
}
```

### List what needs a person

```
GET /api/exceptions
```

HTTP 200

```json
{
  "data": [
    {
      "id": 5,
      "kind": "invalid_row",
      "status": "open",
      "receipt": "SMP0000009",
      "amount": null,
      "accountRaw": null,
      "detail": "Line 12: 1,500.50 has cents. The app records whole shillings only.",
      "createdAt": 1795849200000,
      "note": null,
      "paymentId": null,
      "requestId": null,
      "suggestions": []
    },
    {
      "id": 4,
      "kind": "unmatched_account",
      "status": "open",
      "receipt": "SMP0000006",
      "amount": 1200,
      "accountRaw": "",
      "detail": "No account number was entered.",
      "createdAt": 1795849200000,
      "note": null,
      "paymentId": 152,
      "requestId": null,
      "suggestions": []
    },
    "... 3 more"
  ]
}
```

### Choose the child for an unmatched payment

```
POST /api/exceptions/3/resolve
{"studentId":10}
```

HTTP 200

```json
{
  "data": {
    "receiptNumber": 150
  }
}
```

### A refused action: the viewer role cannot import

```
POST /api/imports (as the read-only treasurer)
```

HTTP 403

```json
{
  "error": {
    "code": "forbidden",
    "message": "Your role cannot do this. Ask a colleague who can."
  }
}
```

### Open a balance (guardian)

```
POST /api/guardian/login
{"admission":"1034","phone":"0700 000 007"}
```

HTTP 200

```json
{
  "data": {
    "guardian": {
      "name": "Guardian 1"
    },
    "csrf": "<token>"
  }
}
```

### A wrong phone gets the same answer as a wrong admission number

```
POST /api/guardian/login
{"admission":"1034","phone":"0700 000 999"}
```

HTTP 401

```json
{
  "error": {
    "code": "unauthenticated",
    "message": "We could not match that admission number and phone number. Check both and try again."
  }
}
```

### Start a prompt (the in-page simulator; no network)

```
POST /api/guardian/payments
{"amount":1500,"phone":"0700 000 007","provider":"simulator","createKey":"doc-example-key-0001"}
```

HTTP 202

```json
{
  "data": {
    "id": "AF6YXWYSV9",
    "state": "awaiting",
    "provider": "simulator",
    "amount": 1500,
    "charge": 1500,
    "isTest": false,
    "phoneMasked": "2547****007",
    "resultText": null,
    "receiptNumber": null,
    "testReceiptNumber": null,
    "createdAt": 1795849200000,
    "needsRetry": false,
    "inReview": false
  }
}
```

### Ask where it stands (after 4 seconds)

```
GET /api/guardian/payments/AF6YXWYSV9
```

HTTP 200

```json
{
  "data": {
    "id": "AF6YXWYSV9",
    "state": "recorded",
    "provider": "simulator",
    "amount": 1500,
    "charge": 1500,
    "isTest": false,
    "phoneMasked": "2547****007",
    "resultText": "Payment received.",
    "receiptNumber": 151,
    "testReceiptNumber": null,
    "createdAt": 1795849200000,
    "needsRetry": false,
    "inReview": false
  }
}
```

### Submitting the same key again returns the same payment and sends nothing new

```
POST /api/guardian/payments (same createKey)
```

HTTP 202

```json
{
  "data": {
    "id": "AF6YXWYSV9",
    "state": "recorded",
    "provider": "simulator",
    "amount": 1500,
    "charge": 1500,
    "isTest": false,
    "phoneMasked": "2547****007",
    "resultText": "Payment received.",
    "receiptNumber": 151,
    "testReceiptNumber": null,
    "createdAt": 1795849200000,
    "needsRetry": false,
    "inReview": false
  }
}
```
