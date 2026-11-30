// A business's budget policy's pure rules (docs/design/purchasing.md §10.8; plan TD-14, the
// owner's answers to Q20 to Q25): what a line is worth on each basis, an order's freight and
// extras spread over its lines to the paisa, waiting requests shown or held, who may set a budget
// or decide an overspend; and property tests of the money on every basis: no stage counts more
// than its lines are worth, an approval turns into its order without a gap or a double count, a
// cancellation releases exactly what was not received, and approvals decided one after another
// (held in the order asked, or not) never pass the ceiling.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  askedBefore,
  BUDGET_BASES,
  BUDGET_POLICY_DEFAULTS,
  budgetBreaches,
  budgetPolicyProblems,
  budgetSetterAuthority,
  budgetStandingOf,
  budgetUsageOf,
  chargedLines,
  gstOn,
  lineValue,
  NO_POLICY,
  overspendAuthority,
  receivedValue,
  spreadCharges,
  type BudgetBasis,
  type BudgetPolicyBody,
  type CommitmentLine,
  type PurchasePolicyBody,
} from '../src/modules/commerce';

const SITE = 'pcx_01M4T00000000000000000S1TE';
const OTHER_SITE = 'pcx_01M4T0000000000000000S1TE2';
const TILES = 'cat_01M4T0000000000000000T1LES';
const NOW = new Date('2026-11-13T06:00:00.000Z');
const LATER = new Date('2026-11-20T06:00:00.000Z');
const EARLIER = new Date('2026-11-12T06:00:00.000Z');

const line = (over: Partial<CommitmentLine>): CommitmentLine => ({
  source: 'order',
  sourceId: 'mto_1',
  lineNo: 1,
  contextId: SITE,
  categoryPath: [TILES],
  quantity: 100,
  amountPaise: 100_000n,
  taxPaise: 18_000n,
  chargesPaise: 0n,
  chargesTaxPaise: 0n,
  sourceStatus: 'paid',
  expiresAt: null,
  createdAt: EARLIER,
  ...over,
});
const worth = {
  amountPaise: 100_000n,
  taxPaise: 18_000n,
  chargesPaise: 5_000n,
  chargesTaxPaise: 900n,
};

describe('what a budget counts of a line (Q20)', () => {
  it('counts goods, then freight and extras, then all with GST', () => {
    expect(lineValue(worth, 'goods')).toBe(100_000n);
    expect(lineValue(worth, 'delivered')).toBe(105_000n);
    expect(lineValue(worth, 'delivered_with_gst')).toBe(123_900n);
  });

  it('taxes half up to the paisa, and nothing at no rate', () => {
    expect(gstOn(50_000n, 1800)).toBe(9_000n);
    expect(gstOn(3n, 1800)).toBe(1n);
    expect(gstOn(2n, 1800)).toBe(0n);
    expect(gstOn(50_000n, 0)).toBe(0n);
    expect(gstOn(0n, 1800)).toBe(0n);
  });

  it('spreads an order’s charges by goods, rounded down, the rest to its last line', () => {
    const lines = [
      { lineNo: 2, amountPaise: 200n },
      { lineNo: 1, amountPaise: 100n },
    ];
    expect(spreadCharges(lines, 100n)).toEqual(
      new Map([
        [1, 33n],
        [2, 67n],
      ]),
    );
    // Goods worth nothing (free samples): equal shares.
    expect(
      spreadCharges(
        [
          { lineNo: 1, amountPaise: 0n },
          { lineNo: 2, amountPaise: 0n },
        ],
        5n,
      ),
    ).toEqual(
      new Map([
        [1, 2n],
        [2, 3n],
      ]),
    );
    expect(spreadCharges(lines, 0n)).toEqual(
      new Map([
        [1, 0n],
        [2, 0n],
      ]),
    );
    expect(spreadCharges([], 100n).size).toBe(0);
  });

  it('always spreads the whole, never a share below nothing or above it', () => {
    fc.assert(
      fc.property(
        fc.array(fc.bigInt({ min: 0n, max: 10_000_000n }), { minLength: 1, maxLength: 20 }),
        fc.bigInt({ min: 0n, max: 5_000_000n }),
        (amounts, total) => {
          const shares = spreadCharges(
            amounts.map((amountPaise, i) => ({ lineNo: i + 1, amountPaise })),
            total,
          );
          const all = [...shares.values()];
          expect(all.reduce((sum, v) => sum + v, 0n)).toBe(total);
          expect(all.every((v) => v >= 0n && v <= total)).toBe(true);
        },
      ),
    );
  });

  it('gives each order’s lines its own charges, and a request’s none', () => {
    const lines = [
      line({ sourceId: 'mto_1', lineNo: 1, amountPaise: 300n }),
      line({ sourceId: 'mto_1', lineNo: 2, amountPaise: 100n }),
      line({ sourceId: 'mto_2', lineNo: 1 }),
      line({ source: 'approval', sourceId: 'pap_1', sourceStatus: 'pending', expiresAt: LATER }),
    ];
    const charged = chargedLines(
      lines,
      new Map([
        [
          'mto_1',
          { freightPaise: 900n, freightGstPaise: 162n, extrasPaise: 100n, extrasGstPaise: 18n },
        ],
        ['pap_1', { freightPaise: 1n, freightGstPaise: 1n, extrasPaise: 1n, extrasGstPaise: 1n }],
      ]),
    );
    expect(charged.map((l) => [l.chargesPaise, l.chargesTaxPaise])).toEqual([
      [750n, 135n],
      [250n, 45n],
      [0n, 0n],
      [0n, 0n],
    ]);
  });
});

describe('waiting requests shown or held (Q21)', () => {
  const usage = {
    requestedPaise: 300n,
    approvedPaise: 200n,
    committedPaise: 400n,
    receivedPaise: 0n,
    invoicedPaise: 0n,
  };
  it('subtracts waiting requests only when they hold, and warns of them when they do not', () => {
    const amounts = { amountPaise: 1_000n, overspendPaise: 0n };
    expect(budgetStandingOf(amounts, usage)).toMatchObject({
      availablePaise: 400n,
      afterWaitingPaise: 100n,
      namedOverspendPaise: 0n,
    });
    expect(budgetStandingOf(amounts, usage, true)).toMatchObject({
      availablePaise: 100n,
      afterWaitingPaise: 100n,
    });
    // All waiting together would pass it: the approver is warned, nothing is refused yet.
    const tight = { amountPaise: 800n, overspendPaise: 0n };
    expect(budgetStandingOf(tight, usage).afterWaitingPaise).toBe(-100n);
  });

  it('orders requests by when they were asked, then by id', () => {
    const mine = { createdAt: NOW, sourceId: 'pap_2' };
    expect(askedBefore({ createdAt: EARLIER, sourceId: 'pap_9' }, mine)).toBe(true);
    expect(askedBefore({ createdAt: NOW, sourceId: 'pap_1' }, mine)).toBe(true);
    expect(askedBefore({ createdAt: NOW, sourceId: 'pap_3' }, mine)).toBe(false);
    expect(askedBefore({ createdAt: LATER, sourceId: 'pap_1' }, mine)).toBe(false);
  });
});

describe('the money on every basis (property tests)', () => {
  const basis = fc.constantFrom<BudgetBasis>(...BUDGET_BASES);
  const amount = fc.bigInt({ min: 0n, max: 100_000_000n });
  const part = fc.bigInt({ min: 0n, max: 20_000_000n });
  const quantity = fc.integer({ min: 1, max: 500 });
  const worthOf = fc.record({
    amountPaise: amount,
    taxPaise: part,
    chargesPaise: part,
    chargesTaxPaise: part,
  });
  const orderLine = fc.record({
    status: fc.constantFrom(
      'pending_payment',
      'paid',
      'dispatched',
      'delivered',
      'cancelled',
      'refunding',
      'refunded',
    ),
    worth: worthOf,
    quantity,
    accepted: fc.integer({ min: 0, max: 600 }),
    closed: fc.integer({ min: 0, max: 600 }),
  });
  const approvalLine = fc.record({
    status: fc.constantFrom('pending', 'approved', 'rejected', 'stale', 'expired', 'used'),
    worth: worthOf,
    inTime: fc.boolean(),
  });
  const ordersOf = (orders: readonly { status: string; worth: typeof worth; quantity: number }[]) =>
    orders.map((x, i) =>
      line({ sourceId: `mto_${i}`, sourceStatus: x.status, quantity: x.quantity, ...x.worth }),
    );

  it('keeps each stage within what its lines are worth on the basis', () => {
    fc.assert(
      fc.property(
        basis,
        fc.array(approvalLine, { maxLength: 8 }),
        fc.array(orderLine, { maxLength: 8 }),
        (on, approvals, orders) => {
          const lines = [
            ...approvals.map((x, i) =>
              line({
                source: 'approval',
                sourceId: `pap_${i}`,
                sourceStatus: x.status,
                expiresAt: x.inTime ? LATER : EARLIER,
                ...x.worth,
              }),
            ),
            ...ordersOf(orders),
          ];
          const received = new Map(
            orders.map((x, i) => [
              `mto_${i}:1`,
              { accepted: x.accepted, notShipped: Math.min(x.closed, x.quantity) },
            ]),
          );
          const usage = budgetUsageOf(lines, NOW, received, undefined, on);
          const ofApprovals = approvals.reduce((s, x) => s + lineValue(x.worth, on), 0n);
          const ofOrders = orders.reduce((s, x) => s + lineValue(x.worth, on), 0n);
          expect(usage.requestedPaise + usage.approvedPaise <= ofApprovals).toBe(true);
          expect(usage.committedPaise <= ofOrders).toBe(true);
          expect(usage.receivedPaise >= 0n && usage.receivedPaise <= usage.committedPaise).toBe(
            true,
          );
          // A richer basis never counts less than a poorer one.
          const goods = budgetUsageOf(lines, NOW, received, undefined, 'goods');
          expect(usage.committedPaise >= goods.committedPaise).toBe(true);
        },
      ),
    );
  });

  it('moves an approval into its order without a gap or a double count, and back on lapse', () => {
    fc.assert(
      fc.property(basis, worthOf, fc.array(orderLine, { maxLength: 5 }), (on, value, others) => {
        const rest = ordersOf(others).map((l, i) => ({ ...l, sourceId: `mto_o${i}` }));
        const held = (lines: CommitmentLine[]) => {
          const u = budgetUsageOf([...rest, ...lines], NOW, new Map(), undefined, on);
          return u.approvedPaise + u.committedPaise;
        };
        const asked = (status: string) =>
          line({ source: 'approval', sourceId: 'pap_1', sourceStatus: status, expiresAt: LATER });
        const placed = (status: string) =>
          line({ sourceId: 'mto_1', sourceStatus: status, ...value });
        // A request knows only its goods and their tax: its order adds the freight it priced.
        const approvedWorth = lineValue({ ...value, chargesPaise: 0n, chargesTaxPaise: 0n }, on);
        const asApproved = held([
          { ...asked('approved'), ...value, chargesPaise: 0n, chargesTaxPaise: 0n },
        ]);
        expect(asApproved - held([])).toBe(approvedWorth);
        // Used up by its checkout in one transaction: only its order counts, once.
        expect(held([asked('used'), placed('pending_payment')]) - held([])).toBe(
          lineValue(value, on),
        );
        // The checkout lapses: its order is cancelled and the approval stands again.
        expect(held([{ ...asked('approved'), ...value }, placed('cancelled')]) - held([])).toBe(
          lineValue(value, on),
        );
      }),
    );
  });

  it('releases on cancellation exactly what was not received, on every basis', () => {
    fc.assert(
      fc.property(basis, worthOf, quantity, fc.integer({ min: 0, max: 600 }), (on, v, units, n) => {
        const received = new Map([['mto_1:1', { accepted: n, notShipped: 0 }]]);
        const at = (status: string) =>
          budgetUsageOf(
            [line({ sourceStatus: status, quantity: units, ...v })],
            NOW,
            received,
            undefined,
            on,
          );
        const whole = lineValue(v, on);
        expect(at('dispatched').committedPaise - at('refunded').committedPaise).toBe(
          whole - receivedValue(whole, units, n),
        );
      }),
    );
  });

  it('never approves past the ceiling, waiting requests held in the order asked or only shown', () => {
    fc.assert(
      fc.property(
        basis,
        fc.boolean(),
        fc.bigInt({ min: 0n, max: 10_000_000n }),
        fc.array(fc.tuple(worthOf, fc.integer({ min: 0, max: 1000 })), { maxLength: 25 }),
        fc.array(fc.nat(), { maxLength: 25 }),
        (on, held, ceiling, asks, order) => {
          let lines: CommitmentLine[] = asks.map(([v, minute], i) =>
            line({
              source: 'approval',
              sourceId: `pap_${String(i).padStart(3, '0')}`,
              sourceStatus: 'pending',
              expiresAt: LATER,
              createdAt: new Date(EARLIER.getTime() + minute * 60_000),
              ...v,
              chargesPaise: 0n,
              chargesTaxPaise: 0n,
            }),
          );
          // Decided in any order; each decision reads what was decided before it (the lock).
          const ids = lines.map((l) => l.sourceId);
          const turns = [...ids].sort(
            (x, y) => (order[ids.indexOf(x)] ?? 0) - (order[ids.indexOf(y)] ?? 0),
          );
          for (const id of turns) {
            const mine = lines.find((l) => l.sourceId === id)!;
            const counted = held
              ? lines.filter(
                  (l) => l.sourceStatus !== 'pending' || l.sourceId === id || askedBefore(l, mine),
                )
              : lines;
            const usage = budgetUsageOf(counted, NOW, new Map(), id, on);
            const standing = budgetStandingOf(
              { amountPaise: ceiling, overspendPaise: 0n },
              usage,
              held,
            );
            const over = budgetBreaches([
              {
                budgetId: 'bdg_1',
                contextId: SITE,
                categoryId: null,
                chargePaise: lineValue(mine, on),
                availablePaise: standing.availablePaise,
              },
            ]);
            const status = over.length === 0 ? 'approved' : 'rejected';
            lines = lines.map((l) => (l.sourceId === id ? { ...l, sourceStatus: status } : l));
          }
          expect(budgetUsageOf(lines, NOW, new Map(), undefined, on).approvedPaise <= ceiling).toBe(
            true,
          );
        },
      ),
    );
  });
});

const APPROVALS: PurchasePolicyBody = {
  ...NO_POLICY,
  enabled: true,
  approvers: [
    { userId: 'usr_member', limitPaise: '100000', contextIds: [SITE] },
    { userId: 'usr_receiver', limitPaise: null, contextIds: null },
  ],
};
const member = { userId: 'usr_member', owner: false, role: 'member' };
const receiver = { userId: 'usr_receiver', owner: false, role: 'receiver' };
const owner = { userId: 'usr_owner', owner: true, role: 'owner' };

describe('who decides an overspend (Q25)', () => {
  const ask = { requestedBy: 'usr_purchaser', amountPaise: 50_000n, contextId: SITE };
  it('keeps a receiver out unless the business lets receivers decide', () => {
    const policy = BUDGET_POLICY_DEFAULTS;
    expect(overspendAuthority(policy, APPROVALS, receiver, ask)).toEqual({ refused: 'receiver' });
    expect(
      overspendAuthority({ ...policy, receiversDecide: true }, APPROVALS, receiver, ask),
    ).toEqual({ as: 'delegate' });
    expect(overspendAuthority(policy, APPROVALS, member, ask)).toEqual({ as: 'delegate' });
    expect(overspendAuthority(policy, APPROVALS, { ...owner, role: 'receiver' }, ask)).toEqual({
      as: 'owner',
    });
    // TD-05's own refusals come first.
    expect(
      overspendAuthority(policy, APPROVALS, receiver, { ...ask, requestedBy: 'usr_receiver' }),
    ).toEqual({ refused: 'own_request' });
    expect(
      overspendAuthority(policy, APPROVALS, member, { ...ask, amountPaise: 100_001n }),
    ).toEqual({ refused: 'over_limit' });
  });
});

describe('who sets a budget (Q23)', () => {
  const ask = (amounts: bigint[], contextId = SITE) => ({ contextId, amountsPaise: amounts });
  const approvers: BudgetPolicyBody = { ...BUDGET_POLICY_DEFAULTS, setBy: 'approvers' };
  it('lets owners only, unless the business lets its named approvers too', () => {
    expect(budgetSetterAuthority(BUDGET_POLICY_DEFAULTS, APPROVALS, owner, ask([9n]))).toEqual({
      as: 'owner',
    });
    expect(
      budgetSetterAuthority(BUDGET_POLICY_DEFAULTS, APPROVALS, member, ask([50_000n])),
    ).toEqual({ refused: 'not_approver' });
    expect(budgetSetterAuthority(approvers, APPROVALS, member, ask([50_000n]))).toEqual({
      as: 'delegate',
    });
  });

  it('keeps a delegate to their sites, their limit now and after, and keeps receivers out', () => {
    expect(budgetSetterAuthority(approvers, APPROVALS, member, ask([1n], OTHER_SITE))).toEqual({
      refused: 'other_site',
    });
    expect(budgetSetterAuthority(approvers, APPROVALS, member, ask([500_000n, 50_000n]))).toEqual({
      refused: 'over_limit',
    });
    const stranger = { userId: 'usr_other', owner: false, role: 'purchaser' };
    expect(budgetSetterAuthority(approvers, APPROVALS, stranger, ask([1n]))).toEqual({
      refused: 'not_approver',
    });
    expect(budgetSetterAuthority(approvers, APPROVALS, receiver, ask([1n]))).toEqual({
      refused: 'receiver',
    });
    expect(
      budgetSetterAuthority(
        { ...approvers, receiversDecide: true },
        APPROVALS,
        receiver,
        ask([1n]),
      ),
    ).toEqual({ as: 'delegate' });
  });
});

describe('a budget policy as saved (§10.8)', () => {
  it('takes only the choices it knows', () => {
    expect(budgetPolicyProblems(BUDGET_POLICY_DEFAULTS)).toEqual([]);
    const wrong = {
      basis: 'gross',
      waitingRequests: 'queued',
      overspendScope: 'site',
      setBy: 'anyone',
      overBudget: 'ignore',
      receiversDecide: 'yes',
    } as unknown as BudgetPolicyBody;
    expect(budgetPolicyProblems(wrong)).toHaveLength(6);
  });

  it('starts from the owner’s accepted defaults', () => {
    expect(BUDGET_POLICY_DEFAULTS).toEqual({
      basis: 'delivered',
      waitingRequests: 'shown',
      overspendScope: 'request',
      setBy: 'owners',
      overBudget: 'refuse',
      receiversDecide: false,
    });
  });
});
