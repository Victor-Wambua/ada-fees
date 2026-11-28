/**
 * Writes docs/API.md. The examples are real: this script runs the Hono app (the same code the browser demo runs) on
 * node:sqlite with the demo seed and a fixed clock, makes the requests, and pastes the answers in. Run: `npm run api-doc`.
 */
import { writeFileSync } from 'node:fs';
import { createServer } from '../src/server/bootstrap.ts';
import { openNodeSqlite } from '../src/server/db/nodeSqlite.ts';
import { seedDemo } from '../src/server/seed.ts';
import { DEMO_ACCOUNTS, DEMO_FAMILY } from '../src/shared/demoAccounts.ts';
import { sampleStatement } from '../src/shared/sampleStatement.ts';
import { ManualClock } from '../src/shared/time.ts';

const clock = new ManualClock(Date.UTC(2026, 10, 28, 7, 0, 0));
const { ctx, app } = createServer({
  db: openNodeSqlite(),
  clock,
  cfg: { scryptN: 1024 },
  cookieMode: 'bridge',
});
await seedDemo(ctx, clock);

const jar = new Map<string, string>();
let csrf = '';
async function call(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const res = await app.request(`http://ada.local${path}`, {
    method,
    headers: {
      'x-ada-cookie': [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      ...(method === 'GET'
        ? {}
        : { 'x-requested-with': 'ada-fees', 'content-type': 'application/json', 'x-csrf-token': csrf }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const set = res.headers.get('x-ada-set-cookie');
  if (set) {
    for (const c of JSON.parse(`[${set}]`) as { name: string; value: string; maxAge: number }[]) {
      if (c.maxAge === 0) jar.delete(c.name);
      else jar.set(c.name, c.value);
    }
  }
  return { status: res.status, json: await res.json().catch(() => null) };
}

/** Shortens long arrays and strings so the page stays readable. */
function trim(v: unknown, depth = 0): unknown {
  if (Array.isArray(v))
    return v.length > 3
      ? [...v.slice(0, 2).map((x) => trim(x, depth + 1)), `... ${v.length - 2} more`]
      : v.map((x) => trim(x, depth + 1));
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trim(x, depth + 1)]));
  if (typeof v === 'string' && v.length > 120) return `${v.slice(0, 117)}...`;
  return v;
}
const block = (title: string, req: string, r: { status: number; json: unknown }) =>
  `### ${title}\n\n\`\`\`\n${req}\n\`\`\`\n\nHTTP ${r.status}\n\n\`\`\`json\n${JSON.stringify(trim(r.json), null, 2)}\n\`\`\`\n`;

const out: string[] = [];
const bursar = DEMO_ACCOUNTS[0];
const login = await call('POST', '/api/auth/login', { username: bursar.username, pin: bursar.pin });
csrf = (login.json as { data: { csrf: string } }).data.csrf;
out.push(
  block('Sign in (staff)', `POST /api/auth/login\n{"username":"bursar","pin":"******"}`, {
    status: login.status,
    json: { data: { user: (login.json as { data: { user: unknown } }).data.user, csrf: '<token>' } },
  }),
);
out.push(block('Read the overview', 'GET /api/dashboard', await call('GET', '/api/dashboard')));
const imp = await call('POST', '/api/imports', {
  filename: 'sample-statement.csv',
  text: sampleStatement(clock.now()),
});
out.push(
  block(
    'Import a paybill statement',
    'POST /api/imports\n{"filename":"sample-statement.csv","text":"Receipt No.,Completion Time,..."}',
    imp,
  ),
);
const ex = await call('GET', '/api/exceptions');
out.push(block('List what needs a person', 'GET /api/exceptions', ex));
const first = (
  ex.json as { data: { id: number; kind: string; suggestions: { studentId: number }[] }[] }
).data.find((e) => e.kind === 'unmatched_account' && e.suggestions.length > 0);
if (first)
  out.push(
    block(
      'Choose the child for an unmatched payment',
      `POST /api/exceptions/${first.id}/resolve\n{"studentId":${first.suggestions[0]?.studentId}}`,
      await call('POST', `/api/exceptions/${first.id}/resolve`, {
        studentId: first.suggestions[0]?.studentId,
      }),
    ),
  );
out.push(
  block(
    'A refused action: the viewer role cannot import',
    'POST /api/imports (as the read-only treasurer)',
    await (async () => {
      jar.clear();
      const v = await call('POST', '/api/auth/login', { username: 'treasurer', pin: DEMO_ACCOUNTS[2].pin });
      csrf = (v.json as { data: { csrf: string } }).data.csrf;
      return call('POST', '/api/imports', { filename: 'x.csv', text: 'x' });
    })(),
  ),
);
jar.clear();
const g = await call('POST', '/api/guardian/login', {
  admission: DEMO_FAMILY.admission,
  phone: DEMO_FAMILY.phone,
});
csrf = (g.json as { data: { csrf: string } }).data.csrf;
out.push(
  block(
    'Open a balance (guardian)',
    'POST /api/guardian/login\n{"admission":"1034","phone":"0700 000 007"}',
    {
      status: g.status,
      json: {
        data: { guardian: (g.json as { data: { guardian: unknown } }).data.guardian, csrf: '<token>' },
      },
    },
  ),
);
const bad = await call('POST', '/api/guardian/login', { admission: '1034', phone: '0700 000 999' });
out.push(
  block(
    'A wrong phone gets the same answer as a wrong admission number',
    'POST /api/guardian/login\n{"admission":"1034","phone":"0700 000 999"}',
    bad,
  ),
);
const pay = await call('POST', '/api/guardian/payments', {
  amount: 1500,
  phone: '0700 000 007',
  provider: 'simulator',
  createKey: 'doc-example-key-0001',
});
out.push(
  block(
    'Start a prompt (the in-page simulator; no network)',
    'POST /api/guardian/payments\n{"amount":1500,"phone":"0700 000 007","provider":"simulator","createKey":"doc-example-key-0001"}',
    pay,
  ),
);
const id = (pay.json as { data: { id: string } }).data.id;
clock.advance(4000);
out.push(
  block(
    'Ask where it stands (after 4 seconds)',
    `GET /api/guardian/payments/${id}`,
    await call('GET', `/api/guardian/payments/${id}`),
  ),
);
const same = await call('POST', '/api/guardian/payments', {
  amount: 1500,
  phone: '0700 000 007',
  provider: 'simulator',
  createKey: 'doc-example-key-0001',
});
out.push(
  block(
    'Submitting the same key again returns the same payment and sends nothing new',
    'POST /api/guardian/payments (same createKey)',
    same,
  ),
);

const doc = `# API

The server is a Hono app (\`src/server/http/app.ts\`). In the browser demo it answers \`fetch('<base>api/...')\` from inside the page; the
same code runs on Node (\`createServer\` in \`src/server/bootstrap.ts\`). JSON in and out. The examples below were produced by
\`npm run api-doc\`, which runs the app on the demo seed and pastes the real answers. Times are UTC milliseconds; dates are
Nairobi \`YYYY-MM-DD\`; amounts are whole shillings (integers).

## Conventions

- Success: \`{ "data": ... }\`. Failure: \`{ "error": { "code", "message", "field"? } }\` with the status below.
- Every state-changing request (anything but \`GET\`) must send \`X-Requested-With: ada-fees\` and the session's \`X-CSRF-Token\`
  (returned by the sign-in call). The session is a cookie (\`HttpOnly; Secure; SameSite=Strict\` on a real host; the demo carries it
  in a header pair because a script cannot read \`Set-Cookie\`).
- Request bodies are limited to 1.1 MB. A longer one is \`413\`.
- Error codes: \`validation\` 422, \`unauthenticated\` 401, \`forbidden\` 403, \`not_found\` 404, \`conflict\` 409, \`term_closed\` 409,
  \`rate_limited\` 429 (with \`Retry-After\`), \`locked\` 423, \`gateway_unreachable\` 502, \`too_large\` 413, \`invariant\` 500.
- Every response carries \`X-Request-Id\` and the security headers listed in the README.

## Endpoints

Roles: **B** bursar, **A** approver, **V** viewer (read only). Guardian endpoints use a separate guardian session.

| Method and path | Who | What |
|---|---|---|
| \`POST /api/auth/login\`, \`POST /api/auth/logout\`, \`GET /api/auth/session\` | all staff | Sign in with username and six-digit PIN |
| \`GET /api/dashboard\`, \`GET /api/counts\` | B A V | Figures, by class, top arrears, channel mix, ledger check |
| \`GET /api/structure\` | B A V | Terms, classes, fee heads, fee structure |
| \`GET /api/students\`, \`GET /api/students/:id\` | B A V | List (filters: \`q\`, \`classId\`, \`owing\`) and one child's ledger |
| \`GET /api/payments\`, \`GET /api/receipts/:n\` | B A V | Payments and one receipt |
| \`GET /api/exceptions\`, \`GET /api/imports\`, \`GET /api/imports/:id/rows\` | B A V | Items to check and past imports |
| \`GET /api/waivers\` | B A V | Bursary and waiver requests |
| \`GET /api/reports/class/:classId\` (\`/csv\`) | B A V | Class balance report; \`?term=\` |
| \`GET /api/terms/:id/summary\` | B A V | Closing summary of a closed term |
| \`GET /api/reminders\` | B A | SMS reminder drafts (nothing is sent) |
| \`GET /api/audit\`, \`GET /api/students/:id/export\` | A | Activity log; everything held about a child |
| \`GET /api/ledger/verify\` | B A V | Re-derives the books and compares |
| \`POST /api/terms\`, \`POST /api/classes\`, \`POST /api/fee-heads\`, \`PUT /api/fee-heads/:id/priority\`, \`PUT /api/fees\` | B | Set-up |
| \`POST /api/students\`, \`POST /api/guardians\`, \`POST /api/students/:id/left\` | B | Students and guardians |
| \`POST /api/terms/:id/invoice\` | B | Invoice the open term (idempotent) |
| \`POST /api/imports\` | B | Import a statement CSV |
| \`POST /api/exceptions/:id/resolve\`, \`/park\`, \`/dismiss\` | B | Deal with an item |
| \`POST /api/waivers\` | B | Request a bursary or waiver |
| \`POST /api/waivers/:id/decision\` | A | Approve or reject (not your own request) |
| \`POST /api/receipts/:n/void\` | A | Void a receipt (a new entry; reason required) |
| \`POST /api/terms/:id/close\` | A | Close the term |
| \`POST /api/guardians/:id/erase\`, \`POST /api/students/:id/anonymise\` | A | Privacy tools |
| \`POST /api/guardian/login\`, \`POST /api/guardian/logout\`, \`GET /api/guardian/session\` | guardian | Admission number and phone |
| \`GET /api/guardian/overview\` | guardian | Own children's ledgers |
| \`POST /api/guardian/payments\`, \`GET /api/guardian/payments\`, \`GET /api/guardian/payments/:id\`, \`POST /api/guardian/payments/:id/retry\` | guardian | Start, list, poll and retry a prompt |
| \`GET /api/guardian/receipts/:n\` | guardian | A receipt that touched one's own child |

Every role check happens inside the service that does the work, so calling an endpoint directly cannot skip it. The browser tests
and \`tests/rbac.test.ts\` call every endpoint above as every role.

## Examples (run, not written)

${out.join('\n')}`;
writeFileSync('docs/API.md', doc);
console.log('docs/API.md written');
