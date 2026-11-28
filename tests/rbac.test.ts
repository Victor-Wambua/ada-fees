import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Client, fixture, type Fixture } from './helpers.ts';

type Role = 'viewer' | 'bursar' | 'approver';
interface Endpoint {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  body?: unknown;
  /** Roles whose request may go through to the service (it may still be refused for other reasons). */
  allow: Role[];
}

const ALL: Role[] = ['viewer', 'bursar', 'approver'];
const endpoints = (f: Fixture): Endpoint[] => [
  { method: 'GET', path: '/api/dashboard', allow: ALL },
  { method: 'GET', path: '/api/counts', allow: ALL },
  { method: 'GET', path: '/api/structure', allow: ALL },
  { method: 'GET', path: '/api/students', allow: ALL },
  { method: 'GET', path: `/api/students/${f.ids.s1}`, allow: ALL },
  { method: 'GET', path: `/api/students/${f.ids.s1}/export`, allow: ['approver'] },
  { method: 'GET', path: '/api/payments', allow: ALL },
  { method: 'GET', path: '/api/receipts/1', allow: ALL },
  { method: 'GET', path: '/api/exceptions', allow: ALL },
  { method: 'GET', path: '/api/imports', allow: ALL },
  { method: 'GET', path: '/api/imports/1/rows', allow: ALL },
  { method: 'GET', path: '/api/waivers', allow: ALL },
  { method: 'GET', path: `/api/reports/class/${f.ids.form1}`, allow: ALL },
  { method: 'GET', path: `/api/reports/class/${f.ids.form1}/csv`, allow: ALL },
  { method: 'GET', path: `/api/terms/${f.ids.term1}/summary`, allow: ALL },
  { method: 'GET', path: '/api/reminders', allow: ['bursar', 'approver'] },
  { method: 'GET', path: '/api/audit', allow: ['approver'] },
  { method: 'GET', path: '/api/ledger/verify', allow: ALL },
  {
    method: 'POST',
    path: '/api/terms',
    body: { name: 'T9', startsOn: '2029-01-01', endsOn: '2029-02-01' },
    allow: ['bursar'],
  },
  { method: 'POST', path: '/api/classes', body: { name: 'Form 9', level: 9 }, allow: ['bursar'] },
  {
    method: 'POST',
    path: '/api/fee-heads',
    body: { code: 'NEWHEAD', name: 'New', priority: 9, appliesTo: 'all' },
    allow: ['bursar'],
  },
  {
    method: 'PUT',
    path: `/api/fee-heads/${f.ids.uniform}/priority`,
    body: { priority: 4 },
    allow: ['bursar'],
  },
  {
    method: 'PUT',
    path: '/api/fees',
    body: { termId: f.ids.term2, classId: f.ids.form1, feeHeadId: f.ids.uniform, amount: 100 },
    allow: ['bursar'],
  },
  {
    method: 'POST',
    path: '/api/students',
    body: { admission: '7777', firstName: 'X', lastName: 'Y', classId: f.ids.form1 },
    allow: ['bursar'],
  },
  { method: 'POST', path: `/api/students/${f.ids.s4}/left`, allow: ['bursar'] },
  { method: 'POST', path: `/api/students/${f.ids.s4}/anonymise`, allow: ['approver'] },
  {
    method: 'POST',
    path: '/api/guardians',
    body: { name: 'G', phone: '0711111111', studentIds: [f.ids.s4] },
    allow: ['bursar'],
  },
  { method: 'POST', path: `/api/guardians/${f.ids.g2}/erase`, allow: ['approver'] },
  { method: 'POST', path: `/api/terms/${f.ids.term1}/invoice`, allow: ['bursar'] },
  { method: 'POST', path: `/api/terms/${f.ids.term1}/close`, allow: ['approver'] },
  {
    method: 'POST',
    path: '/api/imports',
    body: { filename: 'a.csv', text: 'Receipt No.,Completion Time,Paid In,A/C No.\n' },
    allow: ['bursar'],
  },
  { method: 'POST', path: '/api/exceptions/1/resolve', body: { studentId: f.ids.s1 }, allow: ['bursar'] },
  { method: 'POST', path: '/api/exceptions/1/park', body: { note: 'checked it' }, allow: ['bursar'] },
  { method: 'POST', path: '/api/exceptions/1/dismiss', body: { note: 'checked it' }, allow: ['bursar'] },
  {
    method: 'POST',
    path: '/api/waivers',
    body: { invoiceLineId: 1, kind: 'waiver', amount: 100, reason: 'a good reason' },
    allow: ['bursar'],
  },
  { method: 'POST', path: '/api/waivers/1/decision', body: { decision: 'approve' }, allow: ['approver'] },
  { method: 'POST', path: '/api/receipts/1/void', body: { reason: 'a good reason' }, allow: ['approver'] },
];

describe('role checks are on the server, for every endpoint', () => {
  for (const role of ALL) {
    test(`as ${role}: out-of-role requests get 403, in-role requests are not refused for role`, async () => {
      const f = await fixture();
      const c = new Client(f);
      await c.signIn(role);
      for (const e of endpoints(f)) {
        const r = await c.request(e.method, e.path, e.body);
        if (e.allow.includes(role))
          assert.ok(
            r.status !== 403 && r.status !== 401,
            `${role} ${e.method} ${e.path} was refused for role: ${r.status} ${JSON.stringify(r.json)}`,
          );
        else assert.equal(r.status, 403, `${role} ${e.method} ${e.path} should be 403, got ${r.status}`);
      }
      f.close();
    });
  }

  test('with no session every staff endpoint is 401', async () => {
    const f = await fixture();
    const c = new Client(f);
    for (const e of endpoints(f)) {
      const r = await c.request(e.method, e.path, e.body);
      assert.equal(r.status, 401, `${e.method} ${e.path}`);
    }
    f.close();
  });

  test('a guardian session is not a staff session on any endpoint', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.guardianSignIn('1001', '0700000001');
    for (const e of endpoints(f)) {
      const r = await c.request(e.method, e.path, e.body);
      assert.equal(r.status, 401, `${e.method} ${e.path}`);
    }
    f.close();
  });

  test('a staff session is not a guardian session either', async () => {
    const f = await fixture();
    const c = new Client(f);
    await c.signIn('approver');
    for (const path of [
      '/api/guardian/overview',
      '/api/guardian/payments',
      '/api/guardian/receipts/1',
      '/api/guardian/session',
    ]) {
      assert.equal((await c.get(path)).status, 401, path);
    }
    f.close();
  });
});
