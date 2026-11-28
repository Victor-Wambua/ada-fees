import { Hono, type Context } from 'hono';
import { toCsv } from '../../domain/csv.ts';
import { AppError } from '../../shared/errors.ts';
import { verifyAuditChain } from '../audit.ts';
import type { Actor, Ctx } from '../context.ts';
import { randomBytes } from '../crypto.ts';
import { verifyLedger } from '../journal.ts';
import { guardianLogin, login, logout, resolveSession } from '../services/auth.ts';
import * as guardian from '../services/guardian.ts';
import * as imports from '../services/imports.ts';
import * as invoicing from '../services/invoicing.ts';
import * as payments from '../services/payments.ts';
import * as privacy from '../services/privacy.ts';
import * as reports from '../services/reports.ts';
import * as setup from '../services/setup.ts';
import * as terms from '../services/terms.ts';
import * as waivers from '../services/waivers.ts';
import { requireStaff } from '../context.ts';
import { clearCookie, readCookie, writeCookie, type CookieMode } from './cookies.ts';

export interface AppOptions {
  ctx: Ctx;
  cookieMode?: CookieMode;
  /** One structured line per request: no names, no phone numbers, no bodies. */
  log?: (line: {
    rid: string;
    method: string;
    path: string;
    status: number;
    ms: number;
    error?: string;
  }) => void;
}

export type AppEnv = {
  Variables: { actor: Actor; csrf: string; token: string; rid: string; errName: string };
};

const STAFF_COOKIE = 'ada_session';
const GUARDIAN_COOKIE = 'ada_guardian';

/** The headers a real deployment sends. A static host cannot, so the demo carries a CSP in a meta tag instead. */
export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
};

const int = (v: string | undefined, what = 'id'): number => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0) throw new AppError('validation', `That ${what} is not valid.`);
  return n;
};

/** Reads a JSON object body, refusing anything larger than the limit or that is not an object. */
async function body(c: Context, max: number): Promise<Record<string, unknown>> {
  const declared = Number(c.req.header('content-length') ?? 0);
  if (declared > max) throw new AppError('too_large', 'That request is too large.');
  const text = await c.req.text();
  if (text.length > max) throw new AppError('too_large', 'That request is too large.');
  if (text === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError('validation', 'The request was not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new AppError('validation', 'The request must be a JSON object.');
  return parsed as Record<string, unknown>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Maps what the database says to something a person can read. Never returns SQL, paths or a stack trace. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const msg = err instanceof Error ? err.message : '';
  if (msg.includes('term_closed'))
    return new AppError('term_closed', 'That term is closed, so it cannot be changed.');
  if (msg.includes('append-only'))
    return new AppError('forbidden', 'Records of money cannot be edited. Record a correction instead.');
  if (msg.includes('invariant'))
    return new AppError('conflict', 'That would take a balance below zero, so nothing was changed.');
  return new AppError('invariant', 'Something went wrong. Nothing was changed.');
}

export function createApp(opts: AppOptions): Hono<AppEnv> {
  const { ctx } = opts;
  const mode: CookieMode = opts.cookieMode ?? 'http';
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const started = ctx.clock.now();
    const rid = Array.from(randomBytes(6), (b) => b.toString(16).padStart(2, '0')).join('');
    c.set('rid', rid);
    await next();
    c.header('x-request-id', rid);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) c.header(k, v);
    const error = c.get('errName');
    opts.log?.({
      rid,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      ms: ctx.clock.now() - started,
      ...(error ? { error } : {}),
    });
  });

  app.onError((err, c) => {
    const e = toAppError(err);
    if (e.code === 'invariant') c.set('errName', err instanceof Error ? err.name : 'error');
    if (e.retryAfterSec !== undefined) c.header('Retry-After', String(e.retryAfterSec));
    return c.json(
      { error: { code: e.code, message: e.message, ...(e.field ? { field: e.field } : {}) } },
      e.status as 400,
    );
  });

  // Every state change must say it comes from this app, and (once signed in) carry the session's CSRF token.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('x-requested-with') !== 'ada-fees') {
      throw new AppError('forbidden', 'That request did not come from this app.');
    }
    await next();
  });

  const staff = async (c: Context<AppEnv>, next: () => Promise<void>) => {
    const token = readCookie(c, mode, STAFF_COOKIE);
    const s = resolveSession(ctx, token, 'staff');
    if (!s) throw new AppError('unauthenticated', 'Sign in to continue.');
    if (c.req.method !== 'GET' && c.req.header('x-csrf-token') !== s.csrf)
      throw new AppError('forbidden', 'Your session needs refreshing. Reload the page.');
    c.set('actor', s.actor);
    c.set('csrf', s.csrf);
    c.set('token', token as string);
    await next();
  };
  const parent = async (c: Context<AppEnv>, next: () => Promise<void>) => {
    const token = readCookie(c, mode, GUARDIAN_COOKIE);
    const s = resolveSession(ctx, token, 'guardian');
    if (!s) throw new AppError('unauthenticated', 'Open your balance first.');
    if (c.req.method !== 'GET' && c.req.header('x-csrf-token') !== s.csrf)
      throw new AppError('forbidden', 'Your session needs refreshing. Reload the page.');
    c.set('actor', s.actor);
    c.set('csrf', s.csrf);
    c.set('token', token as string);
    await next();
  };

  const A = (c: Context<AppEnv>): Actor => c.get('actor');
  const B = (c: Context) => body(c, ctx.cfg.maxBodyBytes);

  app.get('/api/health', (c) => c.json({ data: { ok: true } }));

  // ---- staff auth ------------------------------------------------------------------------------------------
  app.post('/api/auth/login', async (c) => {
    const b = await B(c);
    const s = await login(ctx, str(b.username), str(b.pin));
    writeCookie(c, mode, STAFF_COOKIE, s.token, ctx.cfg.sessionMaxMs / 1000);
    return c.json({ data: { user: s.actor, csrf: s.csrf } });
  });
  app.get('/api/auth/session', staff, (c) => c.json({ data: { user: A(c), csrf: c.get('csrf') } }));
  app.post('/api/auth/logout', async (c) => {
    logout(ctx, readCookie(c, mode, STAFF_COOKIE));
    clearCookie(c, mode, STAFF_COOKIE);
    return c.json({ data: { ok: true } });
  });

  // ---- staff reads ------------------------------------------------------------------------------------------
  app.get('/api/dashboard', staff, (c) => c.json({ data: reports.dashboard(ctx, A(c)) }));
  app.get('/api/counts', staff, (c) => c.json({ data: reports.counts(ctx, A(c)) }));
  app.get('/api/structure', staff, (c) => c.json({ data: reports.listStructure(ctx, A(c)) }));
  app.get('/api/students', staff, (c) => {
    const classId = c.req.query('classId');
    const q = c.req.query('q');
    return c.json({
      data: reports.listStudents(ctx, A(c), {
        ...(classId ? { classId: int(classId) } : {}),
        ...(q ? { q } : {}),
        owingOnly: c.req.query('owing') === '1',
      }),
    });
  });
  app.get('/api/students/:id', staff, (c) =>
    c.json({ data: reports.studentLedger(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.get('/api/students/:id/export', staff, (c) =>
    c.json({ data: privacy.exportStudentData(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.get('/api/payments', staff, (c) => c.json({ data: reports.listPayments(ctx, A(c)) }));
  app.get('/api/receipts/:n', staff, (c) => {
    requireStaff(A(c), ['bursar', 'approver', 'viewer']);
    return c.json({ data: reports.receiptView(ctx, int(c.req.param('n'), 'receipt number'), 'staff') });
  });
  app.get('/api/exceptions', staff, (c) =>
    c.json({ data: imports.listExceptions(ctx, A(c), c.req.query('status') === 'all' ? 'all' : 'open') }),
  );
  app.get('/api/imports', staff, (c) => c.json({ data: imports.listImports(ctx, A(c)) }));
  app.get('/api/imports/:id/rows', staff, (c) =>
    c.json({ data: imports.importRows(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.get('/api/waivers', staff, (c) =>
    c.json({ data: waivers.listWaivers(ctx, A(c), c.req.query('status')) }),
  );
  app.get('/api/reports/class/:classId', staff, (c) => {
    const t = c.req.query('term');
    return c.json({
      data: reports.classBalanceReport(ctx, A(c), int(c.req.param('classId')), t ? int(t) : undefined),
    });
  });
  app.get('/api/reports/class/:classId/csv', staff, (c) => {
    const t = c.req.query('term');
    const r = reports.classBalanceReport(ctx, A(c), int(c.req.param('classId')), t ? int(t) : undefined);
    const csv = toCsv(
      ['admission', 'first_name', 'invoiced', 'brought_forward', 'paid', 'waived', 'balance'],
      r.rows.map((x) => [
        x.admission,
        x.firstName,
        x.invoiced,
        x.broughtForward,
        x.paid,
        x.waived,
        x.balance,
      ]),
    );
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="balances-${r.className.replace(/\W+/g, '-')}.csv"`,
    });
  });
  app.get('/api/terms/:id/summary', staff, (c) =>
    c.json({ data: terms.closingSummary(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.get('/api/reminders', staff, (c) => c.json({ data: reports.reminderDrafts(ctx, A(c)) }));
  app.get('/api/audit', staff, (c) => {
    requireStaff(A(c), ['approver']);
    const limit = Math.min(200, int(c.req.query('limit') ?? '50', 'limit'));
    return c.json({
      data: {
        intact: verifyAuditChain(ctx) === null,
        items: ctx.db.all(
          'SELECT id, at, actor_kind, actor_name, action, entity_type, entity_id, detail FROM audit_log ORDER BY id DESC LIMIT ?',
          limit,
        ),
      },
    });
  });
  app.get('/api/ledger/verify', staff, (c) => {
    requireStaff(A(c), ['bursar', 'approver', 'viewer']);
    return c.json({ data: verifyLedger(ctx) });
  });

  // ---- staff writes ------------------------------------------------------------------------------------------
  app.post('/api/terms', staff, async (c) =>
    c.json(
      {
        data: {
          id: setup.addTerm(ctx, A(c), (await B(c)) as { name: unknown; startsOn: unknown; endsOn: unknown }),
        },
      },
      201,
    ),
  );
  app.post('/api/classes', staff, async (c) =>
    c.json(
      { data: { id: setup.addClass(ctx, A(c), (await B(c)) as { name: unknown; level: unknown }) } },
      201,
    ),
  );
  app.post('/api/fee-heads', staff, async (c) =>
    c.json(
      {
        data: {
          id: setup.addFeeHead(
            ctx,
            A(c),
            (await B(c)) as { code: unknown; name: unknown; priority: unknown; appliesTo: unknown },
          ),
        },
      },
      201,
    ),
  );
  app.put('/api/fee-heads/:id/priority', staff, async (c) => {
    setup.setHeadPriority(ctx, A(c), int(c.req.param('id')), (await B(c)).priority);
    return c.json({ data: { ok: true } });
  });
  app.put('/api/fees', staff, async (c) => {
    const b = await B(c);
    setup.setFee(ctx, A(c), {
      termId: int(String(b.termId)),
      classId: int(String(b.classId)),
      feeHeadId: int(String(b.feeHeadId)),
      amount: b.amount,
    });
    return c.json({ data: { ok: true } });
  });
  app.post('/api/students', staff, async (c) => {
    const b = await B(c);
    return c.json(
      {
        data: {
          id: setup.addStudent(ctx, A(c), { ...b, classId: int(String(b.classId)) } as setup.StudentInput),
        },
      },
      201,
    );
  });
  app.post('/api/students/:id/left', staff, (c) => {
    privacy.markStudentLeft(ctx, A(c), int(c.req.param('id')));
    return c.json({ data: { ok: true } });
  });
  app.post('/api/students/:id/anonymise', staff, (c) => {
    privacy.anonymiseStudent(ctx, A(c), int(c.req.param('id')));
    return c.json({ data: { ok: true } });
  });
  app.post('/api/guardians', staff, async (c) => {
    const b = await B(c);
    const ids = Array.isArray(b.studentIds) ? b.studentIds.map((x) => int(String(x))) : [];
    return c.json(
      { data: { id: setup.addGuardian(ctx, A(c), { name: b.name, phone: b.phone, studentIds: ids }) } },
      201,
    );
  });
  app.post('/api/guardians/:id/erase', staff, (c) => {
    privacy.eraseGuardian(ctx, A(c), int(c.req.param('id')));
    return c.json({ data: { ok: true } });
  });
  app.post('/api/terms/:id/invoice', staff, (c) =>
    c.json({ data: invoicing.invoiceTerm(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.post('/api/terms/:id/close', staff, (c) =>
    c.json({ data: terms.closeTerm(ctx, A(c), int(c.req.param('id'))) }),
  );
  app.post('/api/imports', staff, async (c) => {
    const b = await B(c);
    return c.json(
      { data: imports.importStatement(ctx, A(c), { filename: str(b.filename), text: str(b.text) }) },
      201,
    );
  });
  app.post('/api/exceptions/:id/resolve', staff, async (c) => {
    const b = await B(c);
    return c.json({
      data: imports.resolveUnmatched(
        ctx,
        A(c),
        int(c.req.param('id')),
        int(String(b.studentId), 'student'),
        b.note,
      ),
    });
  });
  app.post('/api/exceptions/:id/park', staff, async (c) => {
    imports.parkException(ctx, A(c), int(c.req.param('id')), (await B(c)).note);
    return c.json({ data: { ok: true } });
  });
  app.post('/api/exceptions/:id/dismiss', staff, async (c) => {
    imports.dismissException(ctx, A(c), int(c.req.param('id')), (await B(c)).note);
    return c.json({ data: { ok: true } });
  });
  app.post('/api/waivers', staff, async (c) => {
    const b = await B(c);
    return c.json(
      {
        data: {
          id: waivers.requestWaiver(ctx, A(c), {
            invoiceLineId: int(String(b.invoiceLineId), 'line'),
            kind: b.kind,
            amount: b.amount,
            reason: b.reason,
          }),
        },
      },
      201,
    );
  });
  app.post('/api/waivers/:id/decision', staff, async (c) => {
    const b = await B(c);
    waivers.decideWaiver(ctx, A(c), int(c.req.param('id')), b.decision as 'approve' | 'reject', b.note);
    return c.json({ data: { ok: true } });
  });
  app.post('/api/receipts/:n/void', staff, async (c) => {
    payments.voidReceipt(ctx, A(c), int(c.req.param('n'), 'receipt number'), str((await B(c)).reason));
    return c.json({ data: { ok: true } });
  });

  // ---- guardians ---------------------------------------------------------------------------------------------
  app.post('/api/guardian/login', async (c) => {
    const b = await B(c);
    const client =
      c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
    const s = guardianLogin(ctx, { admission: str(b.admission), phone: str(b.phone), client });
    writeCookie(c, mode, GUARDIAN_COOKIE, s.token, ctx.cfg.guardianMaxMs / 1000);
    return c.json({ data: { csrf: s.csrf, guardian: { name: s.actor.name } } });
  });
  app.post('/api/guardian/logout', async (c) => {
    logout(ctx, readCookie(c, mode, GUARDIAN_COOKIE));
    clearCookie(c, mode, GUARDIAN_COOKIE);
    return c.json({ data: { ok: true } });
  });
  app.get('/api/guardian/session', parent, (c) =>
    c.json({ data: { csrf: c.get('csrf'), guardian: { name: A(c).name } } }),
  );
  app.get('/api/guardian/overview', parent, (c) => c.json({ data: guardian.guardianOverview(ctx, A(c)) }));
  app.get('/api/guardian/payments', parent, (c) => c.json({ data: guardian.recentRequests(ctx, A(c)) }));
  app.post('/api/guardian/payments', parent, async (c) => {
    const b = await B(c);
    const split = Array.isArray(b.split) ? (b.split as { studentId: number; amount: number }[]) : undefined;
    const r = await guardian.startPayment(ctx, A(c), {
      ...b,
      ...(split ? { split } : {}),
    } as guardian.StartInput);
    return c.json({ data: r }, 202);
  });
  app.get('/api/guardian/payments/:id', parent, async (c) =>
    c.json({ data: await guardian.refreshRequest(ctx, A(c), c.req.param('id') ?? '', c.req.query('phone')) }),
  );
  app.post('/api/guardian/payments/:id/retry', parent, async (c) =>
    c.json({
      data: await guardian.refreshRequest(ctx, A(c), c.req.param('id') ?? '', str((await B(c)).phone)),
    }),
  );
  app.get('/api/guardian/receipts/:n', parent, (c) => {
    const a = A(c);
    return c.json({
      data: reports.receiptView(ctx, int(c.req.param('n'), 'receipt number'), {
        guardianId: (a as { id: number }).id,
      }),
    });
  });

  app.notFound((c) =>
    c.json({ error: { code: 'not_found', message: 'There is nothing at that address.' } }, 404),
  );
  return app;
}
