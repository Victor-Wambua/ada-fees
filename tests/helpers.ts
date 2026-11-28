import assert from 'node:assert/strict';
import initSqlJs from 'sql.js';
import { createServer } from '../src/server/bootstrap.ts';
import type { Actor, Ctx, Config } from '../src/server/context.ts';
import { ensureSchema } from '../src/server/db/init.ts';
import { openNodeSqlite } from '../src/server/db/nodeSqlite.ts';
import { openSqlJs } from '../src/server/db/sqljs.ts';
import type { Db } from '../src/server/db/types.ts';
import { createSimulator } from '../src/server/gateway/simulator.ts';
import type {
  CreatePaymentInput,
  GatewayClient,
  GatewayConfig,
  GatewayPayment,
} from '../src/server/gateway/types.ts';
import { GatewayError } from '../src/server/gateway/types.ts';
import { createUser } from '../src/server/services/auth.ts';
import * as setup from '../src/server/services/setup.ts';
import { invoiceTerm } from '../src/server/services/invoicing.ts';
import { ManualClock } from '../src/shared/time.ts';

/**
 * No test may reach a live gateway. Any network call that is not injected fails loudly, and the two gateway
 * hosts are named so the failure says why.
 */
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  throw new Error(`Tests must not use the network: ${url}`);
}) as typeof fetch;
export const _realFetchForNothing = realFetch;

export const DRIVER = process.env.ADA_TEST_DB === 'sqljs' ? 'sqljs' : 'node';
const SQL = await initSqlJs();

export function openDb(): Db {
  return DRIVER === 'sqljs' ? openSqlJs(SQL) : openNodeSqlite();
}

/** 28 November 2026, 10:00 in Nairobi (a Saturday). Tests move the clock explicitly and never read the real one. */
export const T0 = Date.UTC(2026, 10, 28, 7, 0, 0);
export const DAY = 86_400_000;

export const TEST_CFG: Partial<Config> = { scryptN: 1024 };

/** A scriptable gateway: the test decides what each payment looks like at each moment. */
export class StubGateway implements GatewayClient {
  readonly created: { input: CreatePaymentInput; key: string }[] = [];
  readonly payments = new Map<string, GatewayPayment>();
  private byKey = new Map<string, GatewayPayment>();
  cap = 150_000;
  down = false;
  /** The gateway refuses to take the request at all. */
  failCreate = false;
  /** The gateway takes the request and makes the payment, but the answer is lost on the way back. */
  dropResponse = false;
  rateLimit: number | null = null;
  polls = 0;
  private n = 0;
  private readonly clock: ManualClock;
  constructor(clock: ManualClock) {
    this.clock = clock;
  }

  async config(): Promise<GatewayConfig> {
    if (this.down) throw new GatewayError('unreachable', 'down');
    return {
      mode: 'mock',
      moves_real_money: false,
      limits: { publishable_key_max_amount: this.cap },
      scenarios: ['success'],
    };
  }
  async createPayment(input: CreatePaymentInput, key: string) {
    if (this.down || this.failCreate) throw new GatewayError('unreachable', 'down');
    const prior = this.byKey.get(key);
    if (prior) return { payment: prior, replayed: true };
    this.created.push({ input, key });
    this.n += 1;
    const now = new Date(this.clock.now()).toISOString();
    const p: GatewayPayment = {
      id: `pay_stub${this.n}`,
      reference: input.reference,
      amount: input.amount,
      currency: 'KES',
      phone_masked: '2547****111',
      status: 'pending',
      created_at: now,
      updated_at: now,
      expires_at: now,
      flags: [],
    };
    this.payments.set(p.id, p);
    this.byKey.set(key, p);
    if (this.dropResponse) throw new GatewayError('unreachable', 'the answer was lost');
    return { payment: p, replayed: false };
  }
  async getPayment(id: string) {
    this.polls += 1;
    if (this.down) throw new GatewayError('unreachable', 'down');
    if (this.rateLimit !== null) throw new GatewayError('rate_limited', 'slow down', this.rateLimit);
    const p = this.payments.get(id);
    if (!p) throw new GatewayError('not_found', 'no such payment');
    return { ...p };
  }
  /** Move a payment to a new state, as the gateway would after the callback and its verification. */
  settle(id: string, patch: Partial<GatewayPayment>): void {
    const p = this.payments.get(id) as GatewayPayment;
    this.payments.set(id, { ...p, ...patch });
  }
  last(): GatewayPayment {
    return [...this.payments.values()].at(-1) as GatewayPayment;
  }
}

export interface Fixture {
  ctx: Ctx;
  clock: ManualClock;
  app: ReturnType<typeof createServer>['app'];
  mock: StubGateway;
  sandbox: StubGateway;
  bursar: Actor;
  approver: Actor;
  viewer: Actor;
  /** ids by name */
  ids: {
    term1: number;
    term2: number;
    form1: number;
    form2: number;
    tuition: number;
    boarding: number;
    uniform: number;
    s1: number;
    s2: number;
    s3: number;
    s4: number;
    g1: number;
    g2: number;
  };
  /** Open the sign-in cookie jar for HTTP-level tests. */
  close(): void;
}

/**
 * A small school: two classes, two terms (Term 1 open, Term 2 upcoming), four children, two guardians (one with
 * two children), a bursar, an approver and a viewer, and a stub gateway. Term 1 is invoiced.
 *
 *   Form 1: tuition 10,000, boarding 5,000 (boarders only)      Form 2: tuition 12,000
 *   1001 Ann (F1, boarder)   1002 Ben (F1)   1003 Cy (F2)   1004 Di (F2)
 *   guardian 1: 1001 + 1003 (phone 0700 000 001)    guardian 2: 1002 (0700 000 002)
 */
export async function fixture(opts: { invoice?: boolean; cfg?: Partial<Config> } = {}): Promise<Fixture> {
  const clock = new ManualClock(T0);
  const db = openDb();
  ensureSchema(db);
  const mock = new StubGateway(clock);
  const sandbox = new StubGateway(clock);
  const { ctx, app } = createServer({
    db,
    clock,
    cfg: { ...TEST_CFG, ...opts.cfg },
    gateways: { gateway_mock: mock, gateway_sandbox: sandbox, simulator: createSimulator(clock) },
    cookieMode: 'bridge',
  });
  db.run(`INSERT INTO school (id, name, paybill) VALUES (1, 'Test School', '000000')`);
  const mk = async (username: string, role: 'bursar' | 'approver' | 'viewer'): Promise<Actor> => ({
    kind: 'staff',
    id: await createUser(ctx, { username, displayName: username, role, pin: '123456' }),
    name: username,
    role,
  });
  const bursar = await mk('bursar', 'bursar');
  const approver = await mk('approver', 'approver');
  const viewer = await mk('viewer', 'viewer');

  const form1 = setup.addClass(ctx, bursar, { name: 'Form 1', level: 1 });
  const form2 = setup.addClass(ctx, bursar, { name: 'Form 2', level: 2 });
  const term1 = setup.addTerm(ctx, bursar, { name: 'Term 1', startsOn: '2026-09-01', endsOn: '2026-11-30' });
  const term2 = setup.addTerm(ctx, bursar, { name: 'Term 2', startsOn: '2027-01-05', endsOn: '2027-04-09' });
  const tuition = setup.addFeeHead(ctx, bursar, {
    code: 'TUITION',
    name: 'Tuition',
    priority: 1,
    appliesTo: 'all',
  });
  const boarding = setup.addFeeHead(ctx, bursar, {
    code: 'BOARDING',
    name: 'Boarding',
    priority: 2,
    appliesTo: 'boarding',
  });
  const uniform = setup.addFeeHead(ctx, bursar, {
    code: 'UNIFORM',
    name: 'Uniform',
    priority: 3,
    appliesTo: 'all',
  });
  for (const term of [term1, term2]) {
    setup.setFee(ctx, bursar, { termId: term, classId: form1, feeHeadId: tuition, amount: 10_000 });
    setup.setFee(ctx, bursar, { termId: term, classId: form1, feeHeadId: boarding, amount: 5_000 });
    setup.setFee(ctx, bursar, { termId: term, classId: form2, feeHeadId: tuition, amount: 12_000 });
  }
  const st = (admission: string, first: string, classId: number, boarding = false) =>
    setup.addStudent(ctx, bursar, { admission, firstName: first, lastName: 'Zuri', classId, boarding });
  const s1 = st('1001', 'Ann', form1, true);
  const s2 = st('1002', 'Ben', form1);
  const s3 = st('1003', 'Cy', form2);
  const s4 = st('1004', 'Di', form2);
  const g1 = setup.addGuardian(ctx, bursar, {
    name: 'Guardian One',
    phone: '0700 000 001',
    studentIds: [s1, s3],
  });
  const g2 = setup.addGuardian(ctx, bursar, { name: 'Guardian Two', phone: '0700000002', studentIds: [s2] });
  if (opts.invoice !== false) invoiceTerm(ctx, bursar, term1);
  return {
    ctx,
    clock,
    app,
    mock,
    sandbox,
    bursar,
    approver,
    viewer,
    ids: { term1, term2, form1, form2, tuition, boarding, uniform, s1, s2, s3, s4, g1, g2 },
    close: () => db.close(),
  };
}

export const guardianActor = (f: Fixture, guardianId: number, name = 'Guardian'): Actor => ({
  kind: 'guardian',
  id: guardianId,
  name,
});

let n = 0;
/** A fresh, valid statement receipt number. */
export const receiptNo = (): string => `TST${String(++n).padStart(7, '0')}`;

/** An HTTP-level client for the Hono app, with a cookie jar like a browser's (through the demo's bridge headers). */
export class Client {
  private readonly f: Fixture;
  private readonly jar = new Map<string, string>();
  csrf = '';
  constructor(f: Fixture) {
    this.f = f;
  }
  async request(
    method: string,
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<{ status: number; json: any; headers: Headers }> {
    const headers: Record<string, string> = {
      'x-ada-cookie': [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '),
      ...(method === 'GET' ? {} : { 'x-requested-with': 'ada-fees', 'content-type': 'application/json' }),
      ...(this.csrf ? { 'x-csrf-token': this.csrf } : {}),
      ...extra,
    };
    const res = await this.f.app.request(`http://ada.test${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const set = res.headers.get('x-ada-set-cookie');
    if (set) {
      for (const c of JSON.parse(`[${set}]`) as { name: string; value: string; maxAge: number }[]) {
        if (c.maxAge === 0) this.jar.delete(c.name);
        else this.jar.set(c.name, c.value);
      }
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* csv or other */
    }
    return { status: res.status, json, headers: res.headers };
  }
  get = (path: string) => this.request('GET', path);
  post = (path: string, body: unknown = {}) => this.request('POST', path, body);
  put = (path: string, body: unknown = {}) => this.request('PUT', path, body);
  async signIn(username: string, pin = '123456'): Promise<void> {
    const r = await this.post('/api/auth/login', { username, pin });
    assert(r.status === 200, `sign-in failed: ${JSON.stringify(r.json)}`);
    this.csrf = r.json.data.csrf;
  }
  async guardianSignIn(admission: string, phone: string): Promise<{ status: number; json: any }> {
    const r = await this.post('/api/guardian/login', { admission, phone });
    if (r.status === 200) this.csrf = r.json.data.csrf;
    return r;
  }
}
