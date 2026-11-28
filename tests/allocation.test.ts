import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fc from 'fast-check';
import { allocate, compareLines, defaultSplit, pour, type OpenLine } from '../src/domain/allocation.ts';
import { lineBalance } from '../src/domain/balance.ts';
import { AppError } from '../src/shared/errors.ts';

const TERMS = ['2026-01-05', '2026-05-04', '2026-09-01'];

const lineArb = (id: number): fc.Arbitrary<OpenLine> =>
  fc.record({
    lineId: fc.constant(id),
    studentId: fc.integer({ min: 1, max: 3 }),
    originTermStart: fc.constantFrom(...TERMS),
    headPriority: fc.integer({ min: 1, max: 5 }),
    balance: fc.integer({ min: 1, max: 50_000 }),
  });

const linesArb = fc
  .integer({ min: 0, max: 12 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => lineArb(i + 1))))
  .map((ls) => ls as OpenLine[]);

const amountArb = fc.integer({ min: 1, max: 400_000 });
const sum = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

describe('allocate: default order (oldest arrears first)', () => {
  test('property: allocations sum to the payment amount', () => {
    fc.assert(
      fc.property(amountArb, linesArb, (amount, lines) => {
        assert.equal(sum(allocate({ amount, lines, creditStudentId: 1 })), amount);
      }),
    );
  });

  test('property: no line receives more than its balance, and every amount is a positive integer', () => {
    fc.assert(
      fc.property(amountArb, linesArb, (amount, lines) => {
        const out = allocate({ amount, lines, creditStudentId: 1 });
        for (const a of out) {
          assert.ok(Number.isSafeInteger(a.amount) && a.amount > 0);
          if (a.lineId !== null) {
            const line = lines.find((l) => l.lineId === a.lineId) as OpenLine;
            assert.ok(a.amount <= line.balance);
          }
        }
        const perLine = new Map<number, number>();
        for (const a of out)
          if (a.lineId !== null) perLine.set(a.lineId, (perLine.get(a.lineId) ?? 0) + a.amount);
        for (const [id, got] of perLine)
          assert.ok(got <= (lines.find((l) => l.lineId === id) as OpenLine).balance);
      }),
    );
  });

  test('property: a later line gets money only when every earlier line is full', () => {
    fc.assert(
      fc.property(amountArb, linesArb, (amount, lines) => {
        const out = allocate({ amount, lines, creditStudentId: 1 });
        const got = new Map(out.filter((a) => a.lineId !== null).map((a) => [a.lineId as number, a.amount]));
        const ordered = [...lines].sort(compareLines);
        let partialSeen = false;
        for (const l of ordered) {
          const paid = got.get(l.lineId) ?? 0;
          if (partialSeen) assert.equal(paid, 0, 'money reached a later line after an unpaid one');
          if (paid < l.balance) partialSeen = true;
        }
      }),
    );
  });

  test('property: a credit appears only when every line is full, and equals the excess', () => {
    fc.assert(
      fc.property(amountArb, linesArb, (amount, lines) => {
        const out = allocate({ amount, lines, creditStudentId: 2 });
        const credit = out.filter((a) => a.lineId === null);
        const owed = lines.reduce((a, l) => a + l.balance, 0);
        if (amount <= owed) assert.equal(credit.length, 0);
        else {
          assert.equal(credit.length, 1);
          assert.equal((credit[0] as { amount: number }).amount, amount - owed);
          assert.equal((credit[0] as { studentId: number }).studentId, 2);
        }
      }),
    );
  });

  test('property: the result does not depend on the order the lines arrive in', () => {
    fc.assert(
      fc.property(amountArb, linesArb, fc.integer(), (amount, lines, seed) => {
        const shuffled = [...lines].sort(
          (a, b) => ((a.lineId * 7919 + seed) % 13) - ((b.lineId * 7919 + seed) % 13),
        );
        assert.deepEqual(
          allocate({ amount, lines, creditStudentId: 1 }),
          allocate({ amount, lines: shuffled, creditStudentId: 1 }),
        );
      }),
    );
  });

  test('property: it is a function (same input, same output) and never mutates its input', () => {
    fc.assert(
      fc.property(amountArb, linesArb, (amount, lines) => {
        const before = JSON.stringify(lines);
        const a = allocate({ amount, lines, creditStudentId: 1 });
        const b = allocate({ amount, lines, creditStudentId: 1 });
        assert.deepEqual(a, b);
        assert.equal(JSON.stringify(lines), before);
      }),
    );
  });

  test('oldest term first, then fee-head priority, then student, then line', () => {
    const lines: OpenLine[] = [
      { lineId: 4, studentId: 1, originTermStart: '2026-05-04', headPriority: 1, balance: 1000 },
      { lineId: 3, studentId: 1, originTermStart: '2026-01-05', headPriority: 3, balance: 1000 },
      { lineId: 2, studentId: 1, originTermStart: '2026-01-05', headPriority: 1, balance: 1000 },
      { lineId: 1, studentId: 2, originTermStart: '2026-01-05', headPriority: 1, balance: 1000 },
    ];
    const out = allocate({ amount: 3500, lines, creditStudentId: 1 });
    assert.deepEqual(
      out.map((a) => [a.lineId, a.amount]),
      [
        [2, 1000],
        [1, 1000],
        [3, 1000],
        [4, 500],
      ],
    );
  });

  test('a head priority the school changed changes the order within a term', () => {
    const mk = (tuition: number, uniform: number): OpenLine[] => [
      { lineId: 1, studentId: 1, originTermStart: '2026-05-04', headPriority: tuition, balance: 5000 },
      { lineId: 2, studentId: 1, originTermStart: '2026-05-04', headPriority: uniform, balance: 5000 },
    ];
    assert.equal(allocate({ amount: 5000, lines: mk(1, 2), creditStudentId: 1 })[0]?.lineId, 1);
    assert.equal(allocate({ amount: 5000, lines: mk(2, 1), creditStudentId: 1 })[0]?.lineId, 2);
  });

  test('a payment with nothing owed becomes a credit for the named child', () => {
    assert.deepEqual(allocate({ amount: 800, lines: [], creditStudentId: 9 }), [
      { studentId: 9, lineId: null, amount: 800 },
    ]);
  });

  test('refuses an amount that is not a positive whole number of shillings', () => {
    for (const amount of [0, -5, 1.5, NaN, Infinity, 10_000_001]) {
      assert.throws(() => allocate({ amount, lines: [], creditStudentId: 1 }), AppError);
    }
  });
});

describe('allocate: sibling split chosen by the guardian', () => {
  const lines: OpenLine[] = [
    { lineId: 1, studentId: 1, originTermStart: '2026-01-05', headPriority: 1, balance: 4000 },
    { lineId: 2, studentId: 1, originTermStart: '2026-05-04', headPriority: 1, balance: 4000 },
    { lineId: 3, studentId: 2, originTermStart: '2026-05-04', headPriority: 1, balance: 3000 },
  ];

  test('each child gets exactly the amount chosen for them, oldest first within the child', () => {
    const out = allocate({
      amount: 6000,
      lines,
      split: [
        { studentId: 2, amount: 2000 },
        { studentId: 1, amount: 4000 },
      ],
      creditStudentId: 1,
    });
    assert.deepEqual(out, [
      { studentId: 1, lineId: 1, amount: 4000 },
      { studentId: 2, lineId: 3, amount: 2000 },
    ]);
  });

  test("more than a child owes becomes that child's credit, not another child's payment", () => {
    const out = allocate({
      amount: 5000,
      lines,
      split: [{ studentId: 2, amount: 5000 }],
      creditStudentId: 1,
    });
    assert.deepEqual(out, [
      { studentId: 2, lineId: 3, amount: 3000 },
      { studentId: 2, lineId: null, amount: 2000 },
    ]);
  });

  test('property: any valid split gives allocations that sum to the payment and to each child amount', () => {
    fc.assert(
      fc.property(
        linesArb,
        fc.array(fc.integer({ min: 1, max: 60_000 }), { minLength: 1, maxLength: 3 }),
        (ls, parts) => {
          const split = parts.map((amount, i) => ({ studentId: i + 1, amount }));
          const amount = parts.reduce((a, b) => a + b, 0);
          const out = allocate({ amount, lines: ls, split, creditStudentId: 1 });
          assert.equal(sum(out), amount);
          for (const s of split) assert.equal(sum(out.filter((a) => a.studentId === s.studentId)), s.amount);
        },
      ),
    );
  });

  test('refuses a split that does not add up, repeats a child, is empty, or has a bad amount', () => {
    const base = { amount: 1000, lines, creditStudentId: 1 };
    assert.throws(() => allocate({ ...base, split: [{ studentId: 1, amount: 900 }] }), /adds up to 900/);
    assert.throws(
      () =>
        allocate({
          ...base,
          split: [
            { studentId: 1, amount: 500 },
            { studentId: 1, amount: 500 },
          ],
        }),
      /twice/,
    );
    assert.throws(() => allocate({ ...base, split: [] }), /at least one child/);
    assert.throws(() => allocate({ ...base, split: [{ studentId: 1, amount: 1000.5 }] }), AppError);
  });

  test('defaultSplit pours oldest first across siblings and puts any excess on the first child', () => {
    assert.deepEqual(defaultSplit(5000, lines, [2, 1]), [{ studentId: 1, amount: 5000 }]);
    assert.deepEqual(defaultSplit(9000, lines, [2, 1]), [
      { studentId: 1, amount: 8000 },
      { studentId: 2, amount: 1000 },
    ]);
    assert.deepEqual(defaultSplit(12_000, lines, [2, 1]), [
      { studentId: 1, amount: 9000 },
      { studentId: 2, amount: 3000 },
    ]);
    assert.deepEqual(defaultSplit(100, [], []), []);
  });
});

describe('pour and balances', () => {
  test('pour reports the remainder and refuses a bad line', () => {
    assert.deepEqual(pour(0, []), { allocations: [], remainder: 0 });
    assert.equal(pour(10, []).remainder, 10);
    assert.throws(() => pour(-1, []), AppError);
    assert.throws(
      () =>
        pour(5, [{ lineId: 1, studentId: 1, originTermStart: '2026-01-05', headPriority: 1, balance: 0 }]),
      /invalid balance/,
    );
  });

  test('property: balance = invoiced - allocated - credit applied - waived - carried, never negative', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.array(fc.nat(100_000), { maxLength: 4 }),
        (invoiced, parts) => {
          const [allocated = 0, creditApplied = 0, waived = 0, carriedForward = 0] = parts;
          const settled = allocated + creditApplied + waived + carriedForward;
          const s = { invoiced, allocated, creditApplied, waived, carriedForward };
          if (settled > invoiced) assert.throws(() => lineBalance(s), /below zero/);
          else assert.equal(lineBalance(s), invoiced - settled);
        },
      ),
    );
  });
});
