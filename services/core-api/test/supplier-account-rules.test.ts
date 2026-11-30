// TD-18's account rules (docs/design/supplier-statements.md S1 to S7): the entries of an order at
// each stage of its money, only final facts posted, a release's deductions by kind, when an order
// is closed and when its payouts do not add up, opening + movements = closing for any entries and
// any cut (property test), the closing made of held, waiting and unexplained, the refund totals
// compared only when nothing is in flight, what is owed back over a period, and the period.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { supplierAccountRules, type paymentStatusRules } from '../src/modules/commerce';

const {
  closingParts,
  entriesOf,
  owedBack,
  postingOf,
  reconcile,
  refundTotals,
  releaseDeductions,
  statementPeriod,
} = supplierAccountRules;
type AccountFacts = supplierAccountRules.AccountFacts;
type HoldRefundFact = paymentStatusRules.HoldRefundFact;
type PayoutFact = paymentStatusRules.PayoutFact;

const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const HOLD = 'hld_1';

const refund = (over: Partial<HoldRefundFact> = {}): HoldRefundFact => ({
  id: 'rf_1',
  kind: 'hold',
  amountPaise: 50_000n,
  contributionPaise: 0n,
  status: 'completed',
  failureCode: null,
  createdAt: at(1),
  completedAt: at(2),
  ...over,
});

const payout = (over: Partial<PayoutFact> = {}): PayoutFact => ({
  id: 'pay_1',
  amountPaise: 900_000n,
  status: 'settled',
  createdAt: at(48),
  instructedAt: at(48),
  settledAt: at(50),
  transferRef: 'trf_1',
  waiting: false,
  ...over,
});

const facts = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  holdId: HOLD,
  paidAt: T0,
  hold: { status: 'held', amountPaise: 1_000_000n, refunds: [] },
  released: null,
  ...over,
});

/** ₹10,000 held: ₹500 freight, ₹400 commission with GST, ₹10 TDS, ₹90 TCS: ₹9,000 to pay. */
const BREAKDOWN = {
  supplyPaise: '950000',
  platformFeePaise: '42373',
  platformFeeGstPaise: '7627',
  commissionPaise: '33898',
  commissionGstPaise: '6102',
  tdsPaise: '1000',
  tcsCgstPaise: '4500',
  tcsSgstPaise: '4500',
  tcsIgstPaise: '0',
};
const released = (payouts: PayoutFact[] = [payout()], breakdown = BREAKDOWN) => ({
  breakdown,
  releasedAt: at(48),
  payouts,
});

const sumOf = (entries: readonly { amountPaise: bigint }[]) =>
  entries.reduce((acc, e) => acc + e.amountPaise, 0n);

describe('an order’s entries (S1, I3)', () => {
  it('posts nothing before the money is captured', () => {
    expect(entriesOf(facts({ paidAt: null }))).toEqual([]);
    expect(
      entriesOf(facts({ hold: { status: 'requested', amountPaise: 1_000_000n, refunds: [] } })),
    ).toEqual([]);
    expect(
      entriesOf(facts({ hold: { status: 'void', amountPaise: 1_000_000n, refunds: [] } })),
    ).toEqual([]);
  });

  it('posts the sale when paid, naming the hold', () => {
    expect(entriesOf(facts())).toEqual([
      { kind: 'sale', amountPaise: 1_000_000n, occurredAt: T0, ref: HOLD },
    ]);
  });

  it('posts a deposit order’s balance as a sale of its own, the first keeping the hold’s key', () => {
    const deposit = {
      intentId: 'pi_1',
      kind: 'first' as const,
      amountPaise: 200_000n,
      capturedAt: T0,
    };
    const balance = {
      intentId: 'pi_2',
      kind: 'top_up' as const,
      amountPaise: 800_000n,
      capturedAt: at(30),
    };
    // Before the balance: the hold is the deposit alone.
    const before = entriesOf(
      facts({ hold: { status: 'held', amountPaise: 200_000n, refunds: [], payments: [deposit] } }),
    );
    expect(before).toEqual([{ kind: 'sale', amountPaise: 200_000n, occurredAt: T0, ref: HOLD }]);
    // After it the hold has grown: the entry already posted is the same, and the balance is added.
    const after = entriesOf(
      facts({
        hold: {
          status: 'held',
          amountPaise: 1_000_000n,
          refunds: [],
          payments: [deposit, balance],
        },
      }),
    );
    expect(after).toEqual([
      ...before,
      { kind: 'sale', amountPaise: 800_000n, occurredAt: at(30), ref: 'pi_2' },
    ]);
  });

  it('leaves out a top-up not captured, and takes the hold whole when top-ups do not fit it', () => {
    const open = { intentId: 'pi_2', kind: 'top_up' as const, amountPaise: 0n, capturedAt: null };
    const whole = [{ kind: 'sale', amountPaise: 1_000_000n, occurredAt: T0, ref: HOLD }];
    expect(
      entriesOf(
        facts({ hold: { status: 'held', amountPaise: 1_000_000n, refunds: [], payments: [open] } }),
      ),
    ).toEqual(whole);
    const over = { ...open, amountPaise: 1_000_000n, capturedAt: at(3) };
    expect(
      entriesOf(
        facts({ hold: { status: 'held', amountPaise: 1_000_000n, refunds: [], payments: [over] } }),
      ),
    ).toEqual(whole);
  });

  it('posts a refund only once Payments completed it, with {Brand}’s share returned', () => {
    const refunds = [
      refund({ id: 'rf_done', amountPaise: 40_000n, contributionPaise: 10_000n }),
      refund({ id: 'rf_asked', status: 'instructed', completedAt: null }),
      refund({ id: 'rf_failed', status: 'failed', completedAt: null }),
      refund({ id: 'rf_dup', kind: 'excess_payment' }),
      refund({ id: 'rf_fee', kind: 'platform' }),
    ];
    const entries = entriesOf(
      facts({ hold: { status: 'held', amountPaise: 1_000_000n, refunds } }),
    );
    expect(entries.filter((e) => e.kind === 'refund')).toEqual([
      { kind: 'refund', amountPaise: -50_000n, occurredAt: at(2), ref: 'rf_done' },
    ]);
  });

  it('posts a release’s deductions by kind and a payout only once settled', () => {
    const entries = entriesOf(
      facts({
        hold: { status: 'released', amountPaise: 1_000_000n, refunds: [] },
        released: released([payout({ status: 'instructed', settledAt: null })]),
      }),
    );
    expect(entries.map((e) => [e.kind, e.amountPaise])).toEqual([
      ['sale', 1_000_000n],
      ['freight', -50_000n],
      ['commission', -40_000n],
      ['tds', -1_000n],
      ['tcs', -9_000n],
    ]);
    expect(entries.slice(1).every((e) => e.occurredAt.getTime() === at(48).getTime())).toBe(true);
    const paid = entriesOf(
      facts({
        hold: { status: 'released', amountPaise: 1_000_000n, refunds: [] },
        released: released(),
      }),
    );
    expect(paid.at(-1)).toEqual({
      kind: 'payout',
      amountPaise: -900_000n,
      occurredAt: at(50),
      ref: 'pay_1',
    });
    expect(sumOf(paid)).toBe(0n);
  });

  it('gives the same entries for the same facts, so a second posting adds none', () => {
    const f = facts({
      hold: { status: 'released', amountPaise: 1_000_000n, refunds: [] },
      released: released(),
    });
    const key = (e: { kind: string; ref: string }) => `${e.kind}|${e.ref}`;
    expect(entriesOf(f).map(key)).toEqual(entriesOf(f).map(key));
    expect(new Set(entriesOf(f).map(key)).size).toBe(entriesOf(f).length);
  });

  it('counts another head and a labour levy the supplier bears, never TDS and TCS twice', () => {
    const d = releaseDeductions(HOLD, {
      ...BREAKDOWN,
      withholdings: JSON.stringify([
        { head: 'ECOM_TDS', amountPaise: '1000' },
        { head: 'GST_TCS', amountPaise: '9000' },
        { head: 'STATE_CESS', amountPaise: '250' },
      ]),
      labourLevies: JSON.stringify([
        { head: 'BOCW', amountPaise: '100', bearer: 'vendor' },
        { head: 'BOCW_P', amountPaise: '700', bearer: 'platform' },
      ]),
    });
    expect(d.filter((x) => x.kind === 'withholding')).toEqual([
      { kind: 'withholding', amountPaise: 250n, ref: `${HOLD}:STATE_CESS` },
      { kind: 'withholding', amountPaise: 100n, ref: `${HOLD}:BOCW` },
    ]);
    expect(d.filter((x) => x.kind === 'tds')).toHaveLength(1);
    // A broken list is no deduction, never a throw.
    expect(releaseDeductions(HOLD, { withholdings: 'not json' })).toEqual([]);
  });
});

describe('posting an order (S2, S5)', () => {
  it('stays open while held, and closes once refunded whole', () => {
    expect(postingOf(facts())).toMatchObject({ closed: false, mismatchPaise: 0n });
    const whole = facts({
      hold: {
        status: 'refunded',
        amountPaise: 1_000_000n,
        refunds: [refund({ amountPaise: 1_000_000n })],
      },
    });
    expect(postingOf(whole)).toMatchObject({ closed: true, releasedAt: null });
    expect(sumOf(postingOf(whole).entries)).toBe(0n);
  });

  it('stays open while a payout is sent or failed, and closes once every payout settled', () => {
    const hold = { status: 'released' as const, amountPaise: 1_000_000n, refunds: [] };
    for (const status of ['pending', 'instructed', 'failed']) {
      expect(
        postingOf(facts({ hold, released: released([payout({ status, settledAt: null })]) })),
      ).toMatchObject({ closed: false, mismatchPaise: 0n });
    }
    expect(postingOf(facts({ hold, released: released() }))).toMatchObject({
      closed: true,
      mismatchPaise: 0n,
      releasedAt: at(48),
    });
  });

  it('finds a release whose payouts do not add up to what its breakdown leaves', () => {
    const hold = { status: 'released' as const, amountPaise: 1_000_000n, refunds: [] };
    const short = postingOf(
      facts({ hold, released: released([payout({ amountPaise: 890_000n })]) }),
    );
    expect(short.mismatchPaise).toBe(-10_000n);
    // The remainder stays in the order's balance.
    expect(sumOf(short.entries)).toBe(10_000n);
  });

  it('takes a part refund before release into what is due', () => {
    const hold = {
      status: 'released' as const,
      amountPaise: 1_000_000n,
      refunds: [refund({ amountPaise: 100_000n })],
    };
    const posting = postingOf(
      facts({ hold, released: released([payout({ amountPaise: 800_000n })]) }),
    );
    expect(posting).toMatchObject({ closed: true, mismatchPaise: 0n });
    expect(sumOf(posting.entries)).toBe(0n);
  });
});

describe('the statement’s arithmetic (I2)', () => {
  it('adds each kind and closes at opening plus every movement', () => {
    const r = reconcile(250_000n, [
      { kind: 'sale', amountPaise: 1_000_000n },
      { kind: 'refund', amountPaise: -50_000n },
      { kind: 'commission', amountPaise: -40_000n },
      { kind: 'payout', amountPaise: -900_000n },
    ]);
    expect(r.totals).toMatchObject({ sale: 1_000_000n, refund: -50_000n, payout: -900_000n });
    expect(r.closingPaise).toBe(260_000n);
  });

  it('reconciles for any entries and any cut: one period’s closing is the next one’s opening', () => {
    const kinds = ['sale', 'refund', 'freight', 'commission', 'tds', 'tcs', 'payout'] as const;
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom(...kinds),
            amount: fc.bigInt({ min: 1n, max: 10_000_000n }),
            hour: fc.integer({ min: 0, max: 1000 }),
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 1000 }),
        (rows, x, y) => {
          const [cut1, cut2] = x <= y ? [x, y] : [y, x];
          const entries = rows.map((r) => ({
            kind: r.kind,
            amountPaise: r.kind === 'sale' ? r.amount : -r.amount,
            hour: r.hour,
          }));
          const before = (h: number) => sumOf(entries.filter((e) => e.hour < h));
          const first = reconcile(
            0n,
            entries.filter((e) => e.hour < cut1),
          );
          const second = reconcile(
            first.closingPaise,
            entries.filter((e) => e.hour >= cut1 && e.hour < cut2),
          );
          expect(first.closingPaise).toBe(before(cut1));
          expect(second.openingPaise).toBe(first.closingPaise);
          expect(second.closingPaise).toBe(before(cut2));
        },
      ),
    );
  });

  it('makes the closing balance of held, waiting for a payout and unexplained', () => {
    const end = at(100);
    const parts = closingParts(
      [
        { orderId: 'held', balancePaise: 700_000n, releasedAt: null, closedAt: null },
        // Released after the period ended: still held at its end.
        { orderId: 'later', balancePaise: 300_000n, releasedAt: at(120), closedAt: null },
        { orderId: 'waiting', balancePaise: 900_000n, releasedAt: at(90), closedAt: null },
        { orderId: 'odd', balancePaise: 10_000n, releasedAt: at(40), closedAt: at(60) },
        { orderId: 'even', balancePaise: 0n, releasedAt: at(40), closedAt: at(60) },
      ],
      end,
    );
    expect(parts).toMatchObject({
      heldPaise: 1_000_000n,
      awaitingPayoutPaise: 900_000n,
      unexplainedPaise: 10_000n,
      unexplained: [{ orderId: 'odd', amountPaise: 10_000n }],
    });
    expect(parts.heldPaise + parts.awaitingPayoutPaise + parts.unexplainedPaise).toBe(1_910_000n);
  });
});

describe('totals across refunds (S6)', () => {
  const base = {
    orderStatus: 'delivered',
    holdPaise: 1_000_000n,
    finished: [{ refundPaise: 40_000n, contributionPaise: 10_000n }],
    returnInFlight: false,
    refunds: [refund({ amountPaise: 40_000n, contributionPaise: 10_000n })],
  };

  it('agrees when Commerce’s finished refunds are what Payments completed, on one basis', () => {
    expect(refundTotals(base)).toEqual({ commercePaise: 50_000n, paymentsPaise: 50_000n });
  });

  it('compares nothing while a refund or a return is in flight, or for a cancelled order', () => {
    expect(
      refundTotals({
        ...base,
        refunds: [...base.refunds, refund({ id: 'rf_2', status: 'requested', completedAt: null })],
      }),
    ).toBeNull();
    expect(refundTotals({ ...base, returnInFlight: true })).toBeNull();
    expect(refundTotals({ ...base, orderStatus: 'refunding' })).toBeNull();
    expect(refundTotals({ ...base, orderStatus: 'cancelled' })).toBeNull();
  });

  it('shows both figures when they differ, and takes a refunded order as its whole hold', () => {
    expect(refundTotals({ ...base, finished: [] })).toEqual({
      commercePaise: 0n,
      paymentsPaise: 50_000n,
    });
    expect(
      refundTotals({
        ...base,
        orderStatus: 'refunded',
        finished: [],
        refunds: [refund({ amountPaise: 1_000_000n })],
      }),
    ).toEqual({ commercePaise: 1_000_000n, paymentsPaise: 1_000_000n });
    // A failed refund and a duplicate payment returned are not the order's refunds.
    expect(
      refundTotals({
        ...base,
        refunds: [
          ...base.refunds,
          refund({ id: 'rf_f', status: 'failed', completedAt: null }),
          refund({ id: 'rf_d', kind: 'excess_payment' }),
        ],
      }),
    ).toEqual({ commercePaise: 50_000n, paymentsPaise: 50_000n });
  });
});

describe('what the supplier owes back (S7)', () => {
  it('carries what was open, adds what was raised and takes what was decided in the period', () => {
    const start = at(100);
    const end = at(200);
    const owed = owedBack(
      [
        { amountPaise: 100n, status: 'open', openedAt: at(10), decidedAt: null },
        { amountPaise: 200n, status: 'recovered', openedAt: at(20), decidedAt: at(150) },
        { amountPaise: 400n, status: 'waived', openedAt: at(120), decidedAt: at(130) },
        { amountPaise: 800n, status: 'open', openedAt: at(160), decidedAt: null },
        // Decided before the period, raised after it: neither counts.
        { amountPaise: 1_600n, status: 'recovered', openedAt: at(5), decidedAt: at(50) },
        { amountPaise: 3_200n, status: 'open', openedAt: at(250), decidedAt: null },
        // Decided after the period: still open at its end.
        { amountPaise: 6_400n, status: 'recovered', openedAt: at(110), decidedAt: at(300) },
      ],
      start,
      end,
    );
    expect(owed).toEqual({
      openingPaise: 300n,
      raisedPaise: 7_600n,
      recoveredPaise: 200n,
      waivedPaise: 400n,
      closingPaise: 7_300n,
    });
  });
});

describe('the period (S3)', () => {
  it('is the IST month asked for, or the current one', () => {
    const p = statementPeriod({ month: '2026-10' }, '2026-11-18', 92);
    expect(p).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
    expect(p.start.toISOString()).toBe('2026-09-30T18:30:00.000Z');
    expect(p.end.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(statementPeriod({}, '2026-11-18', 92)).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(statementPeriod({ month: '2028-02' }, '2026-11-18', 92).to).toBe('2028-02-29');
  });

  it('is whole IST days when given, within the longest allowed', () => {
    const p = statementPeriod({ from: '2026-10-10', to: '2026-10-12' }, '2026-11-18', 92);
    expect(p.start.toISOString()).toBe('2026-10-09T18:30:00.000Z');
    expect(p.end.toISOString()).toBe('2026-10-12T18:30:00.000Z');
    const refused = (input: { month?: string; from?: string; to?: string }) => {
      try {
        statementPeriod(input, '2026-11-18', 92);
        return null;
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    expect(refused({ from: '2026-10-12', to: '2026-10-10' })).toBe('PERIOD_INVALID');
    expect(refused({ from: '2026-10-12' })).toBe('PERIOD_INVALID');
    expect(refused({ from: '2026-02-30', to: '2026-03-01' })).toBe('PERIOD_INVALID');
    expect(refused({ from: '2026-01-01', to: '2026-06-01' })).toBe('PERIOD_INVALID');
    expect(refused({ month: '2026-10', from: '2026-10-01', to: '2026-10-02' })).toBe(
      'PERIOD_INVALID',
    );
    expect(refused({ month: '2026-13' })).toBe('PERIOD_INVALID');
  });
});
