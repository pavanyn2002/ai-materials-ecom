// TD-17's rules (docs/design/supplier-credit.md D5 to D13): what an account has available (never
// negative), whether a checkout fits, an entry's due day and standing with and without a dispute,
// overdue blocking, how a payment is allocated oldest due first or as named (conserving the
// amount, property test), how a new entry takes unallocated money and an excess is given back
// (conserving it, property test), which reminder is owed on a day, who decides an over-limit
// approval, and what a cart on credit may carry.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { supplierCreditCheckoutRules, supplierCreditRules as r } from '../src/modules/commerce';

const { assertCreditRequest, creditSupplierOf } = supplierCreditCheckoutRules;

const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const money = (amountPaise: bigint, reversedPaise = 0n, paidPaise = 0n) => ({
  amountPaise,
  reversedPaise,
  paidPaise,
});
const open = (id: string, owedPaise: bigint, dueOn: string | null, minutes = 0): r.Open => ({
  id,
  owedPaise,
  dueOn,
  createdAt: at(minutes),
});
const sum = (allocations: { paise: string }[]) =>
  allocations.reduce((total, a) => total + BigInt(a.paise), 0n);

describe('exposure and what is available (D6)', () => {
  it('owes an entry’s amount less what was reversed and paid, never below zero', () => {
    expect(r.owedOn(money(100_000n))).toBe(100_000n);
    expect(r.owedOn(money(100_000n, 30_000n, 20_000n))).toBe(50_000n);
    expect(r.owedOn(money(100_000n, 100_000n))).toBe(0n);
    expect(r.owedOn(money(100_000n, 0n, 100_001n))).toBe(0n);
  });

  it('adds up what is owed on every entry', () => {
    expect(r.exposureOf([])).toBe(0n);
    expect(r.exposureOf([money(100n), money(200n, 50n), money(300n, 0n, 300n)])).toBe(250n);
  });

  it('never has less than nothing available, whatever the exposure', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.bigInt({ min: 0n, max: 10n ** 13n }),
        (limit, exposure) => {
          const available = r.availableOf(limit, exposure);
          expect(available).toBeGreaterThanOrEqual(0n);
          expect(available).toBe(limit > exposure ? limit - exposure : 0n);
        },
      ),
    );
  });

  it('fits an amount up to what is available, and says by how much it falls short', () => {
    expect(r.capacityFor(500_000n, 500_000n)).toEqual({ fits: true });
    expect(r.capacityFor(500_000n, 500_001n)).toEqual({ fits: false, shortPaise: 1n });
    expect(r.capacityFor(0n, 1n)).toEqual({ fits: false, shortPaise: 1n });
  });

  it('keeps an entry open until it is paid or reversed away', () => {
    expect(r.entryStatus(money(100n))).toBe('open');
    expect(r.entryStatus(money(100n, 40n, 50n))).toBe('open');
    expect(r.entryStatus(money(100n, 40n, 60n))).toBe('paid');
    expect(r.entryStatus(money(100n, 0n, 100n))).toBe('paid');
    expect(r.entryStatus(money(100n, 100n))).toBe('reversed');
  });
});

describe('days (D8)', () => {
  it('adds days across months and years, forwards and back', () => {
    expect(r.addDays('2026-11-02', 30)).toBe('2026-12-02');
    expect(r.addDays('2026-12-20', 30)).toBe('2027-01-19');
    expect(r.addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(r.addDays('2026-11-02', -3)).toBe('2026-10-30');
    expect(r.daysBetween('2026-11-02', '2026-12-02')).toBe(30);
    expect(r.daysBetween('2026-12-02', '2026-11-02')).toBe(-30);
  });

  it('falls due the account’s terms after the day delivered in full', () => {
    expect(r.dueDay('2026-11-02', 30)).toBe('2026-12-02');
    expect(r.dueDay('2026-11-02', 1)).toBe('2026-11-03');
  });

  it('refuses what is not a day', () => {
    expect(() => r.addDays('02/11/2026', 1)).toThrow();
  });
});

describe('where an entry stands (D8, D11)', () => {
  const entry = (
    dueOn: string | null,
    disputed = false,
    status: 'open' | 'paid' | 'reversed' = 'open',
  ) => ({
    status,
    disputed,
    dueOn,
  });

  it('is not due before its day, due on it and overdue after', () => {
    expect(r.standingOf(entry('2026-12-02'), '2026-12-01')).toBe('not_due');
    expect(r.standingOf(entry('2026-12-02'), '2026-12-02')).toBe('due');
    expect(r.standingOf(entry('2026-12-02'), '2026-12-03')).toBe('overdue');
  });

  it('is not due while the order has not been delivered', () => {
    expect(r.standingOf(entry(null), '2027-06-01')).toBe('not_due');
  });

  it('is disputed, neither due nor overdue, while its hold carries a dispute', () => {
    expect(r.standingOf(entry('2026-12-02', true), '2027-01-01')).toBe('disputed');
  });

  it('keeps its due day when the dispute clears: it is overdue again, not extended', () => {
    expect(r.standingOf(entry('2026-12-02', false), '2027-01-01')).toBe('overdue');
  });

  it('is paid or reversed whatever its day', () => {
    expect(r.standingOf(entry('2026-12-02', true, 'paid'), '2027-01-01')).toBe('paid');
    expect(r.standingOf(entry('2026-12-02', false, 'reversed'), '2027-01-01')).toBe('reversed');
  });

  it('counts days past due, never below zero', () => {
    expect(r.daysPastDue('2026-12-02', '2026-12-09')).toBe(7);
    expect(r.daysPastDue('2026-12-02', '2026-11-30')).toBe(0);
    expect(r.daysPastDue(null, '2026-12-09')).toBe(0);
  });
});

describe('overdue blocks new credit (D9)', () => {
  const entry = (dueOn: string, disputed = false) => ({
    ...money(100_000n),
    status: 'open' as const,
    disputed,
    dueOn,
  });

  it('blocks from the day after the due day with no grace, and later with one', () => {
    const rule = { enabled: true, graceDays: 0 };
    expect(r.overdueBlocks([entry('2026-12-02')], '2026-12-02', rule)).toBe(false);
    expect(r.overdueBlocks([entry('2026-12-02')], '2026-12-03', rule)).toBe(true);
    const grace = { enabled: true, graceDays: 7 };
    expect(r.overdueBlocks([entry('2026-12-02')], '2026-12-09', grace)).toBe(false);
    expect(r.overdueBlocks([entry('2026-12-02')], '2026-12-10', grace)).toBe(true);
  });

  it('does not block for a disputed entry, or when the supplier switched it off', () => {
    expect(
      r.overdueBlocks([entry('2026-12-02', true)], '2027-01-01', { enabled: true, graceDays: 0 }),
    ).toBe(false);
    expect(
      r.overdueBlocks([entry('2026-12-02')], '2027-01-01', { enabled: false, graceDays: 0 }),
    ).toBe(false);
  });

  it('does not block for an entry that is paid', () => {
    const paid = { ...entry('2026-12-02'), paidPaise: 100_000n, status: 'paid' as const };
    expect(r.overdueBlocks([paid], '2027-01-01', { enabled: true, graceDays: 0 })).toBe(false);
  });
});

describe('allocating a payment (D10)', () => {
  it('pays the oldest due first, then undelivered orders by when they were placed', () => {
    const entries = [
      open('late', 100n, '2026-12-20', 1),
      open('undelivered', 100n, null, 2),
      open('early', 100n, '2026-12-01', 3),
      open('placed-first', 100n, null, 0),
    ];
    expect(r.oldestFirst(entries).map((e) => e.id)).toEqual([
      'early',
      'late',
      'placed-first',
      'undelivered',
    ]);
    const done = r.allocate(250n, entries);
    expect(done.allocations).toEqual([
      { entryId: 'early', paise: '100' },
      { entryId: 'late', paise: '100' },
      { entryId: 'placed-first', paise: '50' },
    ]);
    expect(done.unallocatedPaise).toBe(0n);
  });

  it('leaves what no entry takes unallocated', () => {
    const done = r.allocate(1_000n, [open('a', 300n, '2026-12-01'), open('b', 200n, '2026-12-02')]);
    expect(sum(done.allocations)).toBe(500n);
    expect(done.unallocatedPaise).toBe(500n);
    expect(r.allocate(100n, []).unallocatedPaise).toBe(100n);
  });

  it('applies exactly the shares it is told to, out of order', () => {
    const entries = [open('a', 300n, '2026-12-01'), open('b', 200n, '2026-12-02')];
    const named = [{ entryId: 'b', paise: 150n }];
    expect(r.namedProblem(400n, entries, named)).toBeNull();
    const done = r.allocate(400n, entries, named);
    expect(done.allocations).toEqual([{ entryId: 'b', paise: '150' }]);
    expect(done.unallocatedPaise).toBe(250n);
  });

  it('refuses names that are unknown, repeated, above what is owed or above the payment', () => {
    const entries = [open('a', 300n, '2026-12-01'), open('b', 200n, '2026-12-02')];
    expect(r.namedProblem(900n, entries, [{ entryId: 'z', paise: 1n }])).toBe('unknown_entry');
    expect(
      r.namedProblem(900n, entries, [
        { entryId: 'a', paise: 1n },
        { entryId: 'a', paise: 1n },
      ]),
    ).toBe('duplicate_entry');
    expect(r.namedProblem(900n, entries, [{ entryId: 'a', paise: 301n }])).toBe('exceeds_owed');
    expect(r.namedProblem(900n, entries, [{ entryId: 'a', paise: 0n }])).toBe('exceeds_owed');
    expect(
      r.namedProblem(400n, entries, [
        { entryId: 'a', paise: 300n },
        { entryId: 'b', paise: 200n },
      ]),
    ).toBe('exceeds_payment');
  });

  it('conserves the amount and never pays an entry more than it owes, for any entries', () => {
    const entry = fc.record({
      owed: fc.bigInt({ min: 1n, max: 1_000_000n }),
      due: fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
      minutes: fc.integer({ min: 0, max: 1_000 }),
    });
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 5_000_000n }),
        fc.array(entry, { maxLength: 12 }),
        (amount, list) => {
          const entries = list.map((e, i) =>
            open(
              `e${i}`,
              e.owed,
              e.due === null ? null : r.addDays('2026-01-01', e.due),
              e.minutes,
            ),
          );
          const done = r.allocate(amount, entries);
          expect(sum(done.allocations) + done.unallocatedPaise).toBe(amount);
          for (const share of done.allocations) {
            expect(BigInt(share.paise)).toBeGreaterThan(0n);
            expect(BigInt(share.paise)).toBeLessThanOrEqual(
              entries.find((e) => e.id === share.entryId)!.owedPaise,
            );
          }
          // Unallocated money only when every entry is paid in full.
          if (done.unallocatedPaise > 0n) {
            expect(sum(done.allocations)).toBe(entries.reduce((t, e) => t + e.owedPaise, 0n));
          }
        },
      ),
    );
  });
});

describe('unallocated money and what is given back (D10, D12)', () => {
  const payment = (
    id: string,
    unallocatedPaise: bigint,
    allocations: { entryId: string; paise: string }[] = [],
  ) => ({
    id,
    unallocatedPaise,
    allocations,
  });

  it('is taken by a new entry, the oldest payment first, up to what it owes', () => {
    const taken = r.takeUnallocated(500n, [
      payment('p1', 200n),
      payment('p2', 0n),
      payment('p3', 900n),
    ]);
    expect(taken).toEqual([
      { id: 'p1', takenPaise: 200n },
      { id: 'p3', takenPaise: 300n },
    ]);
    expect(r.takeUnallocated(0n, [payment('p1', 200n)])).toEqual([]);
  });

  it('adds the entry’s share to a payment’s allocations and takes it from what is unallocated', () => {
    const next = r.appliedTo(payment('p1', 500n, [{ entryId: 'a', paise: '100' }]), 'b', 200n);
    expect(next.unallocatedPaise).toBe(300n);
    expect(next.allocations).toEqual([
      { entryId: 'a', paise: '100' },
      { entryId: 'b', paise: '200' },
    ]);
    expect(r.appliedTo(next, 'b', 50n).allocations.find((a) => a.entryId === 'b')?.paise).toBe(
      '250',
    );
  });

  it('gives an excess back from the most recent payment that paid the entry', () => {
    const payments = [
      payment('old', 0n, [{ entryId: 'a', paise: '400' }]),
      payment('new', 0n, [
        { entryId: 'a', paise: '300' },
        { entryId: 'b', paise: '50' },
      ]),
    ];
    const back = r.giveBack('a', 500n, payments);
    expect(back.leftPaise).toBe(0n);
    expect(back.changed.map((p) => [p.id, p.unallocatedPaise])).toEqual([
      ['new', 300n],
      ['old', 200n],
    ]);
    expect(back.changed[0]!.allocations).toEqual([{ entryId: 'b', paise: '50' }]);
    expect(back.changed[1]!.allocations).toEqual([{ entryId: 'a', paise: '200' }]);
  });

  it('reports what no payment could give back', () => {
    const back = r.giveBack('a', 500n, [payment('p', 0n, [{ entryId: 'a', paise: '100' }])]);
    expect(back.leftPaise).toBe(400n);
  });

  it('conserves money when it is taken and given back, for any payments', () => {
    const rows = fc.array(fc.bigInt({ min: 0n, max: 1_000_000n }), { minLength: 1, maxLength: 6 });
    fc.assert(
      fc.property(rows, fc.bigInt({ min: 1n, max: 3_000_000n }), (unallocated, owed) => {
        const payments = unallocated.map((u, i) => payment(`p${i}`, u));
        const taken = r.takeUnallocated(owed, payments);
        const total = taken.reduce((t, p) => t + p.takenPaise, 0n);
        expect(total).toBeLessThanOrEqual(owed);
        expect(total).toBeLessThanOrEqual(unallocated.reduce((t, u) => t + u, 0n));
        let after = payments;
        for (const part of taken) {
          after = after.map((p) => (p.id === part.id ? r.appliedTo(p, 'e', part.takenPaise) : p));
        }
        const back = r.giveBack('e', total, after);
        expect(back.leftPaise).toBe(0n);
        const restored = after.map((p) => back.changed.find((c) => c.id === p.id) ?? p);
        expect(restored.map((p) => p.unallocatedPaise)).toEqual(unallocated);
      }),
    );
  });
});

describe('reminders (D13, SC6)', () => {
  const offsets = [-3, 0, 3, 7, 14];

  it('owes none before the first offset’s day', () => {
    expect(r.reminderPlan('2026-12-10', '2026-12-06', offsets, [])).toEqual({
      send: null,
      passed: [],
    });
  });

  it('owes the offset on its own day, and not again once sent', () => {
    expect(r.reminderPlan('2026-12-10', '2026-12-07', offsets, [])).toEqual({
      send: -3,
      passed: [-3],
    });
    expect(r.reminderPlan('2026-12-10', '2026-12-07', offsets, [-3])).toEqual({
      send: null,
      passed: [-3],
    });
    expect(r.reminderPlan('2026-12-10', '2026-12-10', offsets, [-3])).toEqual({
      send: 0,
      passed: [-3, 0],
    });
  });

  it('sends only the latest of several passed offsets, and marks them all', () => {
    expect(r.reminderPlan('2026-12-10', '2026-12-18', offsets, [])).toEqual({
      send: 7,
      passed: [-3, 0, 3, 7],
    });
  });

  it('sends each offset at most once over any run of days', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), (extraDays) => {
        const sent: number[] = [];
        let marked: number[] = [];
        for (let day = 0; day <= extraDays; day += 1) {
          const plan = r.reminderPlan('2026-12-10', r.addDays('2026-12-01', day), offsets, marked);
          if (plan.send !== null) sent.push(plan.send);
          marked = plan.passed;
        }
        expect(new Set(sent).size).toBe(sent.length);
        expect(sent.every((o) => offsets.includes(o))).toBe(true);
      }),
    );
  });

  it('accepts a list of whole days around the due day and refuses the rest', () => {
    expect(r.validOffsets([-3, 0, 3])).toBe(true);
    expect(r.validOffsets([])).toBe(false);
    expect(r.validOffsets([1, 1])).toBe(false);
    expect(r.validOffsets([400])).toBe(false);
    expect(r.validOffsets([1.5])).toBe(false);
    expect(r.validOffsets(Array.from({ length: 11 }, (_, i) => i))).toBe(false);
  });
});

describe('over-limit approvals (D7, SC5)', () => {
  const approved = (amountPaise: bigint, expiresAt: Date | null = at(60)) => ({
    status: 'approved' as const,
    amountPaise,
    expiresAt,
  });

  it('lets only whom the supplier’s setting names decide', () => {
    expect(r.mayDecide('owner', { isOwner: true, canManageMoney: true })).toBe(true);
    expect(r.mayDecide('owner', { isOwner: false, canManageMoney: true })).toBe(false);
    expect(r.mayDecide('money', { isOwner: false, canManageMoney: true })).toBe(true);
    expect(r.mayDecide('money', { isOwner: true, canManageMoney: false })).toBe(false);
    expect(r.mayDecide('nobody', { isOwner: true, canManageMoney: true })).toBe(false);
  });

  it('is usable for an amount up to what was approved, within its hours', () => {
    expect(r.overLimitUsable(approved(500_000n), 500_000n, at(0))).toBe(true);
    expect(r.overLimitUsable(approved(500_000n), 500_001n, at(0))).toBe(false);
    expect(r.overLimitUsable(approved(500_000n), 100n, at(61))).toBe(false);
    expect(r.overLimitStatus(approved(500_000n), at(61))).toBe('expired');
    expect(r.overLimitStatus(approved(500_000n), at(59))).toBe('approved');
  });

  it('is never usable once used, refused, withdrawn or only asked', () => {
    for (const status of ['used', 'refused', 'withdrawn', 'asked'] as const) {
      expect(r.overLimitUsable({ status, amountPaise: 9n, expiresAt: at(60) }, 1n, at(0))).toBe(
        false,
      );
    }
  });
});

describe('the account and its terms (D3, Q7)', () => {
  it('takes new orders only while active', () => {
    expect(r.takesOrders('active')).toBe(true);
    expect(r.takesOrders('paused')).toBe(false);
    expect(r.takesOrders('closed')).toBe(false);
  });

  it('asks the buyer to have accepted the terms in force, when the supplier requires it', () => {
    expect(r.termsAccepted({ termsVersion: 2, acceptedVersion: 2 }, true)).toBe(true);
    expect(r.termsAccepted({ termsVersion: 2, acceptedVersion: 1 }, true)).toBe(false);
    expect(r.termsAccepted({ termsVersion: 1, acceptedVersion: null }, true)).toBe(false);
    expect(r.termsAccepted({ termsVersion: 1, acceptedVersion: null }, false)).toBe(true);
  });
});

describe('what a checkout on credit may carry (D5)', () => {
  const request = {
    enabled: true,
    buyerOrgId: 'org_t',
    placeOrgIds: ['org_t'],
    emi: false,
    deposit: false,
    sharedTrip: false,
  };
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (error as { code?: string; details?: { remove?: string } }).code;
    }
    return null;
  };
  const removed = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return (error as { details?: { remove?: string } }).details?.remove;
    }
    return null;
  };

  it('is fine for a business’s purchase placed by one who places them', () => {
    expect(() => assertCreditRequest(request)).not.toThrow();
  });

  it('refuses a switch off, a person’s cart and a member who does not place', () => {
    expect(code(() => assertCreditRequest({ ...request, enabled: false }))).toBe(
      'SUPPLIER_CREDIT_UNAVAILABLE',
    );
    expect(code(() => assertCreditRequest({ ...request, buyerOrgId: null }))).toBe(
      'SUPPLIER_CREDIT_BUSINESS',
    );
    expect(code(() => assertCreditRequest({ ...request, placeOrgIds: [] }))).toBe(
      'PLACE_NOT_ALLOWED',
    );
  });

  it('names what to take off: an EMI plan, a deposit or a shared trip', () => {
    expect(removed(() => assertCreditRequest({ ...request, emi: true }))).toBe('emi');
    expect(removed(() => assertCreditRequest({ ...request, deposit: true }))).toBe('deposit');
    expect(removed(() => assertCreditRequest({ ...request, sharedTrip: true }))).toBe(
      'shared_trip',
    );
  });

  it('answers the one supplier of a cart, however many outlets ship it', () => {
    const orders = [
      { sellerOrgId: 'org_s', sample: false },
      { sellerOrgId: 'org_s', sample: false },
    ];
    expect(creditSupplierOf({ orders, installations: 0, promotionsApplied: false })).toBe('org_s');
  });

  it('refuses several suppliers, samples, installations and a promotion', () => {
    const one = [{ sellerOrgId: 'org_s', sample: false }];
    const two = [...one, { sellerOrgId: 'org_u', sample: false }];
    expect(
      code(() => creditSupplierOf({ orders: two, installations: 0, promotionsApplied: false })),
    ).toBe('SUPPLIER_CREDIT_ONE_SUPPLIER');
    expect(
      removed(() =>
        creditSupplierOf({
          orders: [...one, { sellerOrgId: 'org_s', sample: true }],
          installations: 0,
          promotionsApplied: false,
        }),
      ),
    ).toBe('sample');
    expect(
      removed(() => creditSupplierOf({ orders: one, installations: 1, promotionsApplied: false })),
    ).toBe('installation');
    expect(
      removed(() => creditSupplierOf({ orders: one, installations: 0, promotionsApplied: true })),
    ).toBe('promotion');
  });
});
