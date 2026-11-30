// TD-14's pure rules (docs/design/purchasing.md §10, B2 to B6): which lines a budget covers, what
// each stage of a purchase counts against it (requested, approved, committed, received) with no
// stage summed twice, what is left, and property tests of the money: an approval turning into an
// order, an order cancelled after part of it was received, an approval running out, and approvals
// decided one after another never spend more than the budget.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BUDGET_OVERSPEND,
  budgetAmountProblem,
  budgetBreaches,
  budgetCovers,
  budgetStandingOf,
  budgetUsageOf,
  NO_BUDGET_USAGE,
  receivedValue,
  type CommitmentLine,
} from '../src/modules/commerce';

const SITE = 'pcx_01M4T00000000000000000S1TE';
const OTHER_SITE = 'pcx_01M4T0000000000000000S1TE2';
const TILES = 'cat_01M4T0000000000000000T1LES';
const FLOORING = 'cat_01M4T00000000000000FL00R1N';
const PAINT = 'cat_01M4T0000000000000000PA1NT';
const NOW = new Date('2026-11-13T06:00:00.000Z');
const LATER = new Date('2026-11-20T06:00:00.000Z');
const EARLIER = new Date('2026-11-12T06:00:00.000Z');

const line = (over: Partial<CommitmentLine>): CommitmentLine => ({
  source: 'order',
  sourceId: 'mto_1',
  lineNo: 1,
  contextId: SITE,
  categoryPath: [TILES, FLOORING],
  quantity: 100,
  amountPaise: 100_000n,
  taxPaise: 0n,
  chargesPaise: 0n,
  chargesTaxPaise: 0n,
  sourceStatus: 'paid',
  expiresAt: null,
  createdAt: EARLIER,
  ...over,
});
const approval = (id: string, status: string, amountPaise: bigint, expiresAt = LATER) =>
  line({ source: 'approval', sourceId: id, sourceStatus: status, amountPaise, expiresAt });
/** What TD-10's receipts say of a line: units accepted, and units the seller will not send. */
const got = (accepted: number, notShipped = 0) => ({ accepted, notShipped });
const order = (id: string, status: string, amountPaise: bigint, quantity = 100) =>
  line({ source: 'order', sourceId: id, sourceStatus: status, amountPaise, quantity });

describe('what a budget covers (B2)', () => {
  it('covers a site’s lines, all or one category with those below it', () => {
    const tile = { contextId: SITE, categoryPath: [TILES, FLOORING] };
    expect(budgetCovers({ contextId: SITE, categoryId: null }, tile)).toBe(true);
    expect(budgetCovers({ contextId: SITE, categoryId: TILES }, tile)).toBe(true);
    // A parent category covers what is below it.
    expect(budgetCovers({ contextId: SITE, categoryId: FLOORING }, tile)).toBe(true);
    expect(budgetCovers({ contextId: SITE, categoryId: PAINT }, tile)).toBe(false);
    expect(budgetCovers({ contextId: OTHER_SITE, categoryId: null }, tile)).toBe(false);
    expect(budgetCovers({ contextId: SITE, categoryId: null }, { ...tile, contextId: null })).toBe(
      false,
    );
  });
});

describe('each stage counted once (B3)', () => {
  it('counts a waiting request as requested and an approval in time as approved', () => {
    const usage = budgetUsageOf(
      [
        approval('pap_1', 'pending', 30_000n),
        approval('pap_2', 'approved', 50_000n),
        // Ran out, decided otherwise, or used by the checkout whose order counts now: nothing.
        approval('pap_3', 'approved', 70_000n, EARLIER),
        approval('pap_4', 'rejected', 11_000n),
        approval('pap_5', 'stale', 13_000n),
        approval('pap_6', 'used', 17_000n),
      ],
      NOW,
    );
    expect(usage).toEqual({ ...NO_BUDGET_USAGE, requestedPaise: 30_000n, approvedPaise: 50_000n });
  });

  it('counts a live order whole and an ended one only for what was received', () => {
    const accepted = new Map([
      ['mto_2:1', got(40)],
      ['mto_3:1', got(25)],
    ]);
    const usage = budgetUsageOf(
      [
        order('mto_1', 'pending_payment', 100_000n),
        order('mto_2', 'dispatched', 100_000n),
        // Cancelled after a quarter was accepted: three quarters are released.
        order('mto_3', 'refunded', 100_000n),
        order('mto_4', 'cancelled', 100_000n),
      ],
      NOW,
      accepted,
    );
    expect(usage).toEqual({
      requestedPaise: 0n,
      approvedPaise: 0n,
      committedPaise: 225_000n,
      receivedPaise: 65_000n,
      invoicedPaise: 0n,
    });
  });

  it('counts a request being decided as approved', () => {
    const lines = [approval('pap_1', 'pending', 30_000n)];
    expect(budgetUsageOf(lines, NOW, new Map(), 'pap_1').approvedPaise).toBe(30_000n);
    expect(budgetUsageOf(lines, NOW, new Map(), 'pap_9').approvedPaise).toBe(0n);
  });

  it('leaves what is left after approved and committed, never after requested or received', () => {
    const standing = budgetStandingOf(
      { amountPaise: 500_000n, overspendPaise: 20_000n },
      {
        requestedPaise: 90_000n,
        approvedPaise: 100_000n,
        committedPaise: 300_000n,
        receivedPaise: 120_000n,
        invoicedPaise: 0n,
      },
    );
    expect(standing).toMatchObject({
      ceilingPaise: 520_000n,
      openPaise: 180_000n,
      availablePaise: 120_000n,
    });
  });
});

describe('receipts and rounding (B4)', () => {
  it('values the units received in proportion, rounded down, all of it when all arrived', () => {
    expect(receivedValue(100_000n, 3, 1)).toBe(33_333n);
    expect(receivedValue(100_000n, 3, 3)).toBe(100_000n);
    expect(receivedValue(100_000n, 3, 5)).toBe(100_000n);
    expect(receivedValue(100_000n, 3, 0)).toBe(0n);
    expect(receivedValue(100_000n, 0, 1)).toBe(0n);
  });

  it('never values more than the line, and more units never value less', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000_000n }),
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 12_000 }),
        fc.integer({ min: 0, max: 12_000 }),
        (amount, quantity, one, other) => {
          const [low, high] = one <= other ? [one, other] : [other, one];
          const lowValue = receivedValue(amount, quantity, low);
          const highValue = receivedValue(amount, quantity, high);
          expect(lowValue >= 0n && highValue <= amount).toBe(true);
          expect(lowValue <= highValue).toBe(true);
        },
      ),
    );
  });
});

describe('the money never counts twice (B3, property tests)', () => {
  const amount = fc.bigInt({ min: 0n, max: 100_000_000n });
  const quantity = fc.integer({ min: 1, max: 500 });
  const approvalLine = fc.record({
    status: fc.constantFrom(
      'pending',
      'approved',
      'rejected',
      'withdrawn',
      'stale',
      'expired',
      'used',
    ),
    amountPaise: amount,
    inTime: fc.boolean(),
  });
  const orderLine = fc.record({
    status: fc.constantFrom(
      'pending_payment',
      'paid',
      'confirmed',
      'dispatched',
      'delivered',
      'released',
      'cancelled',
      'refunding',
      'refunded',
    ),
    amountPaise: amount,
    quantity,
    accepted: fc.integer({ min: 0, max: 600 }),
  });

  it('keeps each stage within what its lines are worth', () => {
    fc.assert(
      fc.property(fc.array(approvalLine), fc.array(orderLine), (approvals, orders) => {
        const lines = [
          ...approvals.map((x, i) =>
            approval(`pap_${i}`, x.status, x.amountPaise, x.inTime ? LATER : EARLIER),
          ),
          ...orders.map((x, i) => order(`mto_${i}`, x.status, x.amountPaise, x.quantity)),
        ];
        const accepted = new Map(orders.map((x, i) => [`mto_${i}:1`, got(x.accepted)]));
        const usage = budgetUsageOf(lines, NOW, accepted);
        const ofApprovals = approvals.reduce((s, x) => s + x.amountPaise, 0n);
        const ofOrders = orders.reduce((s, x) => s + x.amountPaise, 0n);
        expect(usage.requestedPaise + usage.approvedPaise <= ofApprovals).toBe(true);
        expect(usage.committedPaise <= ofOrders).toBe(true);
        expect(usage.receivedPaise <= usage.committedPaise).toBe(true);
        expect(usage.receivedPaise >= 0n).toBe(true);
      }),
    );
  });

  it('moves an approval into its order without a gap or a double count, and back on lapse', () => {
    fc.assert(
      fc.property(amount, fc.array(orderLine, { maxLength: 5 }), (worth, others) => {
        const rest = others.map((x, i) => order(`mto_o${i}`, x.status, x.amountPaise, x.quantity));
        const accepted = new Map(others.map((x, i) => [`mto_o${i}:1`, got(x.accepted)]));
        const held = (lines: CommitmentLine[]) => {
          const u = budgetUsageOf([...rest, ...lines], NOW, accepted);
          return u.approvedPaise + u.committedPaise;
        };
        const approved = held([approval('pap_1', 'approved', worth)]);
        // The checkout uses the approval up and its order is placed, in one transaction.
        const placed = held([
          approval('pap_1', 'used', worth),
          order('mto_1', 'pending_payment', worth),
        ]);
        // It lapses unpaid: the order is cancelled and the approval stands again.
        const lapsed = held([
          approval('pap_1', 'approved', worth),
          order('mto_1', 'cancelled', worth),
        ]);
        expect(placed).toBe(approved);
        expect(lapsed).toBe(approved);
      }),
    );
  });

  it('releases on cancellation exactly what was not received', () => {
    fc.assert(
      fc.property(amount, quantity, fc.integer({ min: 0, max: 600 }), (worth, units, n) => {
        const accepted = new Map([['mto_1:1', got(n)]]);
        const live = budgetUsageOf([order('mto_1', 'confirmed', worth, units)], NOW, accepted);
        const ended = budgetUsageOf([order('mto_1', 'refunded', worth, units)], NOW, accepted);
        expect(live.committedPaise - ended.committedPaise).toBe(
          worth - receivedValue(worth, units, n),
        );
        expect(ended.receivedPaise).toBe(live.receivedPaise);
      }),
    );
  });

  it('commits a live line less what the seller closed, never receiving more than that', () => {
    fc.assert(
      fc.property(
        amount,
        quantity,
        fc.integer({ min: 0, max: 600 }),
        fc.integer({ min: 0, max: 600 }),
        (worth, units, accepted, closed) => {
          const notShipped = Math.min(closed, units);
          const lines = [order('mto_1', 'dispatched', worth, units)];
          const usage = budgetUsageOf(
            lines,
            NOW,
            new Map([['mto_1:1', got(accepted, notShipped)]]),
          );
          expect(usage.committedPaise).toBe(receivedValue(worth, units, units - notShipped));
          expect(usage.receivedPaise <= usage.committedPaise).toBe(true);
        },
      ),
    );
    // 100 ordered, 60 sent, the rest closed: 60's value stays committed.
    const closed = budgetUsageOf(
      [order('mto_1', 'dispatched', 9_000_000n, 100)],
      NOW,
      new Map([['mto_1:1', got(0, 40)]]),
    );
    expect(closed.committedPaise).toBe(5_400_000n);
  });

  it('never approves past the ceiling, whatever the requests and their order', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.array(fc.bigInt({ min: 1n, max: 2_000_000n }), { maxLength: 40 }),
        (ceiling, asks) => {
          // Each decision reads what was approved before it (the site's lock serialises them).
          let lines: CommitmentLine[] = asks.map((a, i) => approval(`pap_${i}`, 'pending', a));
          for (const [i, ask] of asks.entries()) {
            const id = `pap_${i}`;
            const usage = budgetUsageOf(lines, NOW, new Map(), id);
            const standing = budgetStandingOf({ amountPaise: ceiling, overspendPaise: 0n }, usage);
            const over = budgetBreaches([
              {
                budgetId: 'bdg_1',
                contextId: SITE,
                categoryId: null,
                chargePaise: ask,
                availablePaise: standing.availablePaise,
              },
            ]);
            const status = over.length === 0 ? 'approved' : 'rejected';
            lines = lines.map((l) => (l.sourceId === id ? { ...l, sourceStatus: status } : l));
          }
          const usage = budgetUsageOf(lines, NOW);
          expect(usage.approvedPaise <= ceiling).toBe(true);
          expect(usage.requestedPaise).toBe(0n);
        },
      ),
    );
  });
});

describe('a purchase over a budget (B5)', () => {
  it('names only budgets it adds to and leaves below nothing', () => {
    const at = (budgetId: string, chargePaise: bigint, availablePaise: bigint) => ({
      budgetId,
      contextId: SITE,
      categoryId: null,
      chargePaise,
      availablePaise,
    });
    expect(
      budgetBreaches([
        at('bdg_1', 10n, -1n),
        at('bdg_2', 0n, -500n),
        at('bdg_3', 10n, 0n),
        at('bdg_4', 10n, 5n),
      ]).map((x) => x.budgetId),
    ).toEqual(['bdg_1']);
  });

  it('takes amounts as whole paise, an overspend more than nothing', () => {
    expect(budgetAmountProblem('150000', false)).toBeNull();
    expect(budgetAmountProblem('0', false)).toBeNull();
    expect(budgetAmountProblem('0', true)).not.toBeNull();
    for (const bad of ['', '-5', '1.5', '01', '1e5', '12345678901234567']) {
      expect(budgetAmountProblem(bad, false)).not.toBeNull();
    }
  });
});

describe('an overspend request (B6)', () => {
  it('is decided once, withdrawn or ended while it waits', () => {
    expect(BUDGET_OVERSPEND.can('pending', 'approved')).toBe(true);
    expect(BUDGET_OVERSPEND.can('pending', 'stale')).toBe(true);
    expect(BUDGET_OVERSPEND.can('approved', 'withdrawn')).toBe(false);
    expect(BUDGET_OVERSPEND.can('rejected', 'approved')).toBe(false);
  });
});
