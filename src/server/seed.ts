import { ensureSchema } from './db/init.ts';
import type { Actor, Ctx } from './context.ts';
import { createUser } from './services/auth.ts';
import { closeTerm } from './services/terms.ts';
import { invoiceTerm } from './services/invoicing.ts';
import { recordPayment } from './services/payments.ts';
import * as setup from './services/setup.ts';
import { decideWaiver, requestWaiver } from './services/waivers.ts';
import { DEMO_ACCOUNTS, DEMO_FAMILY } from '../shared/demoAccounts.ts';
import { SAMPLE_KNOWN_PROMPT_RECEIPT } from '../shared/sampleStatement.ts';
import {
  addDays,
  nairobiDate,
  startOfNairobiDate,
  startOfNairobiWeek,
  type TimeControl,
} from '../shared/time.ts';

/**
 * Builds a school with a believable history by running the real services, in order, with the clock moved back:
 * Term 1 invoiced, paid over weeks, a bursary approved and the term closed with arrears carried forward; Term 2
 * invoiced and part-paid up to today; Term 3 waiting. Every name, number and receipt is made up. Same seed, same school.
 */
const FIRST = [
  'Wanjiru',
  'Otieno',
  'Achieng',
  'Kiprono',
  'Mwende',
  'Barasa',
  'Njeri',
  'Omondi',
  'Chebet',
  'Mutiso',
  'Atieno',
  'Kamau',
  'Naliaka',
  'Mbugua',
  'Akinyi',
  'Kibet',
  'Wairimu',
  'Odhiambo',
  'Jepkoech',
  'Maina',
  'Nyambura',
  'Ouma',
  'Cheptoo',
  'Kariuki',
  'Awino',
  'Mutua',
  'Wambui',
  'Onyango',
  'Jelagat',
  "Ndung'u",
  'Anyango',
  'Korir',
  'Nekesa',
  'Gitau',
  'Adhiambo',
  'Kiplagat',
  'Mumbi',
  'Wekesa',
  'Auma',
  'Rotich',
  'Nduta',
  'Simiyu',
  'Apiyo',
  'Langat',
  'Wangari',
  'Juma',
  'Moraa',
  'Cheruiyot',
];
const LAST = [
  'Kimani',
  'Odero',
  'Waweru',
  'Chelimo',
  'Musyoka',
  'Wafula',
  'Gathoni',
  'Owino',
  'Kosgei',
  'Mwangi',
  'Ochieng',
  'Muriuki',
  'Wanyama',
  'Njoroge',
  'Otiende',
  'Kirui',
  'Nzomo',
  'Wamalwa',
  'Karanja',
  'Ongeri',
  'Tanui',
  'Mburu',
  'Obiero',
  'Kemboi',
];

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Event {
  at: number;
  run: () => void | Promise<void>;
}

/** Lets the browser paint and answer a tap between slices of the seed, so starting up never freezes the page. */
const yieldToMain = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export async function seedDemo(ctx: Ctx, clock: TimeControl): Promise<void> {
  if (!ensureSchema(ctx.db)) return;
  const realNow = clock.now();
  const rand = rng(20261128);

  // ---- the calendar, relative to today ---------------------------------------------------------------------
  const t2Start = nairobiDate(startOfNairobiWeek(realNow) - 5 * WEEK);
  const t2End = addDays(t2Start, 8 * 7 + 4);
  const t1End = addDays(t2Start, -3 * 7);
  const t1Start = addDays(t1End, -13 * 7);
  const t3Start = addDays(t2End, 3 * 7);
  const t3End = addDays(t3Start, 12 * 7 + 4);

  ctx.db.run(
    `INSERT INTO school (id, name, paybill) VALUES (1, ?, ?)`,
    'Mwanzo Hill Secondary School (sample)',
    '000000',
  );
  const users: Record<string, Actor> = {};
  for (const a of DEMO_ACCOUNTS) {
    const id = await createUser(ctx, a);
    users[a.role] = { kind: 'staff', id, name: a.displayName, role: a.role };
  }
  const bursar = users.bursar as Actor;
  const approver = users.approver as Actor;

  clock.travelTo(startOfNairobiDate(t1Start) + 8 * 3_600_000);
  const classes = ['Form 1', 'Form 2', 'Form 3', 'Form 4'].map((name, i) =>
    setup.addClass(ctx, bursar, { name, level: i + 1 }),
  );
  const term1 = setup.addTerm(ctx, bursar, { name: 'Term 1', startsOn: t1Start, endsOn: t1End });
  const term2 = setup.addTerm(ctx, bursar, { name: 'Term 2', startsOn: t2Start, endsOn: t2End });
  const term3 = setup.addTerm(ctx, bursar, { name: 'Term 3', startsOn: t3Start, endsOn: t3End });
  const head = (code: string, name: string, priority: number, appliesTo: string) =>
    setup.addFeeHead(ctx, bursar, { code, name, priority, appliesTo });
  const tuition = head('TUITION', 'Tuition', 1, 'all');
  const boarding = head('BOARDING', 'Boarding', 2, 'boarding');
  const transport = head('TRANSPORT', 'Transport', 3, 'transport');
  const uniform = head('UNIFORM', 'Uniform', 4, 'all');
  const activity = head('ACTIVITY', 'Activities', 5, 'all');
  const TUITION = [18_000, 19_000, 20_500, 21_500];
  for (const [ti, term] of [term1, term2, term3].entries()) {
    classes.forEach((classId, ci) => {
      setup.setFee(ctx, bursar, {
        termId: term,
        classId,
        feeHeadId: tuition,
        amount: (TUITION[ci] as number) + ti * 500,
      });
      setup.setFee(ctx, bursar, { termId: term, classId, feeHeadId: boarding, amount: 14_000 });
      setup.setFee(ctx, bursar, { termId: term, classId, feeHeadId: transport, amount: 6_500 });
      setup.setFee(ctx, bursar, { termId: term, classId, feeHeadId: activity, amount: 1_500 });
      if (ci === 0 && ti === 0)
        setup.setFee(ctx, bursar, { termId: term, classId, feeHeadId: uniform, amount: 3_500 });
    });
  }

  // Form 4 is 1021..1032, Form 3 1033..1044, Form 2 1045..1056, Form 1 1057..1068.
  const students: { id: number; admission: string; classIndex: number }[] = [];
  for (let i = 0; i < 48; i++) {
    const classIndex = 3 - Math.floor(i / 12);
    const admission = String(1021 + i);
    const id = setup.addStudent(ctx, bursar, {
      admission,
      firstName: FIRST[i] as string,
      lastName: LAST[(i * 5 + 3) % LAST.length] as string,
      classId: classes[classIndex] as number,
      boarding: i % 5 < 2,
      transport: i % 4 === 1,
    });
    students.push({ id, admission, classIndex });
  }
  const byAdmission = (a: string) => students.find((s) => s.admission === a) as (typeof students)[number];

  // One guardian per child, except six families where one guardian has two children.
  const siblingPairs: [string, string][] = [
    ['1034', '1058'],
    ['1023', '1047'],
    ['1036', '1061'],
    ['1028', '1052'],
    ['1040', '1065'],
    ['1031', '1055'],
  ];
  const paired = new Set(siblingPairs.flat());
  let phoneN = 7;
  siblingPairs.forEach(([a, b], i) => {
    setup.addGuardian(ctx, bursar, {
      name: `Guardian ${i + 1}`,
      phone: i === 0 ? DEMO_FAMILY.phone : `0700000${String(100 + i).padStart(3, '0')}`,
      studentIds: [byAdmission(a).id, byAdmission(b).id],
    });
  });
  for (const s of students) {
    if (paired.has(s.admission)) continue;
    phoneN += 1;
    setup.addGuardian(ctx, bursar, {
      name: `Guardian ${s.admission}`,
      phone: `07000${String(10_000 + phoneN * 7).slice(-5)}`,
      studentIds: [s.id],
    });
  }

  // ---- Term 1: invoiced, paid over the term, one bursary, then closed ----------------------------------------------
  const events: Event[] = [];
  const t1Open = startOfNairobiDate(t1Start);
  const t1Close = startOfNairobiDate(t1End) + 16 * 3_600_000;
  let receiptN = 0;
  const receipt = () => `SEED${String(++receiptN).padStart(6, '0')}`;
  const pay = (
    s: { id: number; admission: string },
    amount: number,
    at: number,
    channel: 'paybill' | 'prompt',
  ) => {
    events.push({
      at,
      run: () => {
        recordPayment(
          ctx,
          { kind: 'system', name: 'system' },
          {
            channel,
            provider: channel === 'paybill' ? 'statement' : 'gateway_mock',
            amount,
            externalId: channel === 'prompt' ? `pay_seed_${receiptN + 1}` : null,
            mpesaReceipt: receipt(),
            payerMasked: '2547****000',
            accountRef: s.admission,
            guardianId: null,
            requestId: null,
            importId: null,
            receivedAt: at,
            target: { kind: 'students', studentIds: [s.id], creditStudentId: s.id },
          },
        );
      },
    });
  };

  clock.travelTo(t1Open + 9 * 3_600_000);
  invoiceTerm(ctx, bursar, term1);
  const fraction = (classIndex: number, i: number) =>
    i % 11 === 0 ? 0 : classIndex === 2 ? 0.4 + rand() * 0.35 : 0.8 + rand() * 0.25;
  const owedAt = (studentId: number, termId: number) =>
    ctx.db.one<{ n: number }>(
      'SELECT COALESCE(SUM(invoiced), 0) AS n FROM line_balances WHERE student_id = ? AND term_id = ?',
      studentId,
      termId,
    )?.n ?? 0;
  students.forEach((s, i) => {
    const total = owedAt(s.id, term1);
    let left = Math.round((total * fraction(s.classIndex, i)) / 100) * 100;
    const parts = 1 + Math.floor(rand() * 3);
    for (let p = 0; p < parts && left > 0; p++) {
      const amt =
        p === parts - 1 ? left : Math.min(left, Math.max(500, Math.round(left / (parts - p) / 100) * 100));
      left -= amt;
      pay(
        s,
        amt,
        t1Open + DAY * (3 + Math.floor(rand() * 85)) + Math.floor(rand() * 10) * 3_600_000,
        p % 2 === 0 ? 'paybill' : 'prompt',
      );
    }
  });
  let waiverId = 0;
  events.push({
    at: t1Open + 1 * DAY,
    run: () => {
      const s = byAdmission('1037');
      const line = ctx.db.one<{ id: number }>(
        'SELECT id FROM invoice_lines WHERE student_id = ? AND term_id = ? AND fee_head_id = ?',
        s.id,
        term1,
        tuition,
      ) as { id: number };
      waiverId = requestWaiver(ctx, bursar, {
        invoiceLineId: line.id,
        kind: 'bursary',
        amount: 5_000,
        reason: 'Board bursary, one term',
      });
    },
  });
  events.push({
    at: t1Open + 2 * DAY,
    run: () => decideWaiver(ctx, approver, waiverId, 'approve', 'Agreed at the board meeting'),
  });
  events.push({ at: t1Close, run: () => void closeTerm(ctx, approver, term1) });
  events.sort((a, b) => a.at - b.at);
  for (const [i, e] of events.entries()) {
    clock.travelTo(e.at);
    await e.run();
    if (i % 6 === 5) await yieldToMain();
  }

  // ---- Term 2: invoiced five weeks ago, part-paid to today ------------------------------------------------------------
  events.length = 0;
  const t2Open = startOfNairobiDate(t2Start);
  clock.travelTo(t2Open + 9 * 3_600_000);
  invoiceTerm(ctx, bursar, term2);
  students.forEach((s, i) => {
    const total = owedAt(s.id, term2);
    let left = Math.round((total * (i % 9 === 0 ? 0 : 0.25 + rand() * 0.6)) / 100) * 100;
    const parts = 1 + Math.floor(rand() * 2);
    for (let p = 0; p < parts && left > 0; p++) {
      const amt = p === parts - 1 ? left : Math.round(left / 2 / 100) * 100 || left;
      left -= amt;
      pay(
        s,
        amt,
        t2Open + DAY * (2 + Math.floor(rand() * 30)) + Math.floor(rand() * 9) * 3_600_000,
        p === 0 ? 'prompt' : 'paybill',
      );
    }
  });
  // A payment already made by prompt that also appears on the sample statement.
  events.push({
    at: realNow - 30 * 3_600_000,
    run: () => {
      const s = byAdmission(DEMO_FAMILY.admission);
      recordPayment(
        ctx,
        { kind: 'system', name: 'system' },
        {
          channel: 'prompt',
          provider: 'gateway_mock',
          amount: 1_000,
          externalId: 'pay_seed_known',
          mpesaReceipt: SAMPLE_KNOWN_PROMPT_RECEIPT,
          payerMasked: '2547****007',
          accountRef: 'AFSEEDKNOWN',
          guardianId: null,
          requestId: null,
          importId: null,
          receivedAt: realNow - 30 * 3_600_000,
          target: { kind: 'students', studentIds: [s.id], creditStudentId: s.id },
        },
      );
    },
  });
  // A few payments today, so the overview has something to show for the day.
  const dayStart = startOfNairobiDate(nairobiDate(realNow));
  const today = Math.max(dayStart + 120_000, realNow - 3 * 3_600_000);
  for (const [adm, amount, channel] of [
    ['1030', 3500, 'prompt'],
    ['1049', 2000, 'prompt'],
    ['1062', 6000, 'paybill'],
  ] as const) {
    pay(byAdmission(adm), amount, today, channel);
  }
  // One request waiting for the approver, so the approval screen is not empty on first open.
  events.push({
    at: realNow - 2 * 3_600_000,
    run: () => {
      const s = byAdmission('1049');
      const line = ctx.db.one<{ id: number }>(
        'SELECT id FROM invoice_lines WHERE student_id = ? AND term_id = ? AND fee_head_id = ?',
        s.id,
        term2,
        tuition,
      ) as { id: number };
      requestWaiver(ctx, bursar, {
        invoiceLineId: line.id,
        kind: 'waiver',
        amount: 3_000,
        reason: 'Sibling discount agreed by the principal',
      });
    },
  });
  events.sort((a, b) => a.at - b.at);
  for (const [i, e] of events.entries()) {
    clock.travelTo(Math.min(e.at, realNow - 60_000));
    await e.run();
    if (i % 6 === 5) await yieldToMain();
  }
  clock.travelTo(realNow);
}
