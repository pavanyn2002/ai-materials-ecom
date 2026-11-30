// TD-12's pure rules (docs/design/payment-visibility.md Y1 to Y5, Y7): the buyer's and the
// supplier's view of a seller order's money, each refund requested never shown as settled, the
// reasons the supplier's money waits, the documents each party may see, and the check's findings
// with their grace and age (property tests: amounts never negative, a refund counted once).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { paymentCheckRules, paymentStatusRules } from '../src/modules/commerce';

const {
  buyerPayment,
  disputeReasons,
  documentsFor,
  receivingRef,
  refundViewState,
  supplierPayout,
} = paymentStatusRules;
const { carryForward, findingsNote, findingsOf, matured, stuckRefund } = paymentCheckRules;
type HoldFact = paymentStatusRules.HoldFact;
type HoldRefundFact = paymentStatusRules.HoldRefundFact;
type PayoutFact = paymentStatusRules.PayoutFact;
type CheckFacts = paymentCheckRules.CheckFacts;

const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);

const refund = (over: Partial<HoldRefundFact> = {}): HoldRefundFact => ({
  id: 'rf_1',
  kind: 'hold',
  amountPaise: 50_000n,
  contributionPaise: 0n,
  status: 'instructed',
  failureCode: null,
  createdAt: at(1),
  completedAt: null,
  ...over,
});

const hold = (over: Partial<HoldFact> = {}): HoldFact => ({
  id: 'hold_1',
  status: 'held',
  amountPaise: 200_000n,
  heldAt: T0,
  releasedAt: null,
  disputes: [],
  refunds: [],
  ...over,
});

const payout = (over: Partial<PayoutFact> = {}): PayoutFact => ({
  id: 'po_1',
  amountPaise: 170_000n,
  status: 'pending',
  createdAt: at(100),
  instructedAt: null,
  settledAt: null,
  transferRef: null,
  waiting: false,
  ...over,
});

const checkout = (
  status: 'pending_payment' | 'paid' | 'lapsed',
  over: Partial<Parameters<typeof buyerPayment>[0]['checkout']> = {},
) => ({
  status,
  createdAt: T0,
  paidAt: status === 'paid' ? at(0.1) : null,
  lapsedAt: status === 'lapsed' ? at(0.5) : null,
  intentId: 'pi_1',
  ...over,
});

describe('the buyer’s payment (Y1)', () => {
  it('is initiated while unpaid, owing the whole order, and failed once the time to pay ran out', () => {
    const open = buyerPayment({
      checkout: checkout('pending_payment'),
      orderPaise: 200_000n,
      refunds: [],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(open.state).toBe('initiated');
    expect(open.outstandingPaise).toBe(200_000n);
    expect(open.paidPaise).toBe(0n);
    const lapsed = buyerPayment({
      checkout: checkout('lapsed'),
      orderPaise: 200_000n,
      refunds: [],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(lapsed.state).toBe('failed');
    expect(lapsed.outstandingPaise).toBe(0n);
    expect(lapsed.timeline.map((e) => e.event)).toEqual(['initiated', 'failed']);
  });

  it('is confirmed once paid, with nothing outstanding but the approved extras beside it', () => {
    const view = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [],
      waiting: [],
      extrasPaise: 15_000n,
    });
    expect(view).toMatchObject({
      state: 'confirmed',
      paidPaise: 200_000n,
      outstandingPaise: 0n,
      extrasPaise: 15_000n,
    });
    expect(view.timeline.map((e) => e.event)).toEqual(['initiated', 'confirmed']);
  });

  it('tells a refund requested from one settled (I2), and a partial refund from the whole', () => {
    const asked = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [refund({ status: 'requested' })],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(asked.state).toBe('refund_pending');
    expect(asked.refundPendingPaise).toBe(50_000n);
    expect(asked.refundedPaise).toBe(0n);
    expect(asked.refunds[0]).toMatchObject({ status: 'requested', settledAt: null });

    const settled = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [refund({ status: 'completed', completedAt: at(30) })],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(settled.state).toBe('refunded');
    expect(settled.refundedPaise).toBe(50_000n);
    expect(settled.refundPendingPaise).toBe(0n);
    expect(settled.timeline.map((e) => e.event)).toEqual([
      'initiated',
      'confirmed',
      'refund_requested',
      'refund_settled',
    ]);
  });

  it('shows a failed refund as failed and the return waiting to be asked again as requested', () => {
    const view = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [refund({ status: 'failed', failureCode: 'BANK_DECLINED' })],
      waiting: [{ ref: 'ret_1', amountPaise: 50_000n, since: at(2) }],
      extrasPaise: 0n,
    });
    expect(view.state).toBe('refund_pending');
    expect(view.refunds.map((r) => [r.source, r.status])).toEqual([
      ['hold', 'failed'],
      ['waiting', 'requested'],
    ]);
    expect(view.refundPendingPaise).toBe(50_000n);
    expect(view.refundedPaise).toBe(0n);
  });

  it('leaves out a refund Finance rejected', () => {
    expect(refundViewState('rejected')).toBeNull();
    expect(refundViewState('awaiting_approval')).toBe('requested');
    expect(refundViewState('instructed')).toBe('requested');
    expect(refundViewState('completed')).toBe('settled');
    const view = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [refund({ status: 'rejected' })],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(view.state).toBe('confirmed');
    expect(view.refunds).toEqual([]);
  });

  it('never counts a refund twice nor any amount below nothing (property)', () => {
    const statuses = [
      'awaiting_approval',
      'requested',
      'instructed',
      'completed',
      'failed',
      'rejected',
    ];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            amount: fc.bigInt({ min: 1n, max: 10_000_000n }),
            status: fc.constantFrom(...statuses),
          }),
          { maxLength: 8 },
        ),
        fc.constantFrom('pending_payment', 'paid', 'lapsed') as fc.Arbitrary<
          'pending_payment' | 'paid' | 'lapsed'
        >,
        (list, status) => {
          const view = buyerPayment({
            checkout: checkout(status),
            orderPaise: 99_000_000n,
            refunds: list.map((r, i) =>
              refund({ id: `rf_${i}`, amountPaise: r.amount, status: r.status, createdAt: at(i) }),
            ),
            waiting: [],
            extrasPaise: 0n,
          });
          const asked = list
            .filter((r) => ['awaiting_approval', 'requested', 'instructed'].includes(r.status))
            .reduce((a, r) => a + r.amount, 0n);
          const done = list
            .filter((r) => r.status === 'completed')
            .reduce((a, r) => a + r.amount, 0n);
          expect(view.refundPendingPaise).toBe(asked);
          expect(view.refundedPaise).toBe(done);
          for (const v of [view.paidPaise, view.outstandingPaise, view.refundedPaise]) {
            expect(v >= 0n).toBe(true);
          }
          expect(view.paidPaise + view.outstandingPaise).toBe(
            status === 'lapsed' ? 0n : 99_000_000n,
          );
        },
      ),
    );
  });
});

describe('the supplier’s payout (Y2)', () => {
  const order = (over: Partial<Parameters<typeof supplierPayout>[0]['order']> = {}) => ({
    status: 'confirmed',
    amountPaise: 180_000n,
    deliveredAt: null,
    releaseAt: null,
    ...over,
  });

  it('is held until delivered, then payable on its day', () => {
    expect(
      supplierPayout({ order: order(), hold: hold(), reasons: [], payouts: [], owedBackPaise: 0n })
        .state,
    ).toBe('held');
    const due = supplierPayout({
      order: order({ status: 'delivered', deliveredAt: at(48), releaseAt: at(48 + 72) }),
      hold: hold(),
      reasons: [],
      payouts: [],
      owedBackPaise: 0n,
    });
    expect(due.state).toBe('payable');
    expect(due.heldPaise).toBe(200_000n);
  });

  it('is disputed while a reason holds it, or the order is in a claim or return', () => {
    const delivered = order({ status: 'delivered', deliveredAt: at(48) });
    expect(
      supplierPayout({
        order: delivered,
        hold: hold(),
        reasons: [{ reason: 'receiving', since: at(50) }],
        payouts: [],
        owedBackPaise: 0n,
      }).state,
    ).toBe('disputed');
    expect(
      supplierPayout({
        order: { ...delivered, status: 'returning' },
        hold: hold(),
        reasons: [],
        payouts: [],
        owedBackPaise: 0n,
      }).state,
    ).toBe('disputed');
  });

  it('is payout pending once released until every payout settles, then paid', () => {
    const released = hold({ status: 'released', releasedAt: at(120) });
    const pending = supplierPayout({
      order: order({ status: 'released', deliveredAt: at(48) }),
      hold: released,
      reasons: [],
      payouts: [payout({ status: 'failed', instructedAt: at(121) })],
      owedBackPaise: 0n,
    });
    expect(pending.state).toBe('payout_pending');
    expect(pending.payouts[0]!.status).toBe('failed');
    expect(pending.payoutPendingPaise).toBe(170_000n);
    expect(pending.heldPaise).toBe(0n);
    const paid = supplierPayout({
      order: order({ status: 'released', deliveredAt: at(48) }),
      hold: released,
      reasons: [],
      payouts: [payout({ status: 'settled', settledAt: at(122), transferRef: 'trf_9' })],
      owedBackPaise: 0n,
    });
    expect(paid.state).toBe('paid');
    expect(paid.paidPaise).toBe(170_000n);
    expect(paid.payouts[0]).toMatchObject({ status: 'paid', bankRef: 'trf_9' });
  });

  it('is none when cancelled and refunded, and counts refunds with {Brand}’s share once', () => {
    expect(
      supplierPayout({
        order: order({ status: 'refunded' }),
        hold: hold({
          status: 'refunded',
          refunds: [refund({ amountPaise: 200_000n, status: 'completed' })],
        }),
        reasons: [],
        payouts: [],
        owedBackPaise: 0n,
      }).state,
    ).toBe('none');
    const part = supplierPayout({
      order: order({ status: 'delivered', deliveredAt: at(48) }),
      hold: hold({
        refunds: [
          refund({ amountPaise: 40_000n, contributionPaise: 2_000n, status: 'completed' }),
          refund({ id: 'rf_2', amountPaise: 9_000n, status: 'failed' }),
        ],
      }),
      reasons: [],
      payouts: [],
      owedBackPaise: 5_000n,
    });
    expect(part.refundedPaise).toBe(42_000n);
    expect(part.heldPaise).toBe(158_000n);
    expect(part.owedBackPaise).toBe(5_000n);
  });

  it('names a payout waiting for the supplier’s account', () => {
    const view = supplierPayout({
      order: order({ status: 'released', deliveredAt: at(48) }),
      hold: hold({ status: 'released' }),
      reasons: [],
      payouts: [payout({ waiting: true })],
      owedBackPaise: 0n,
    });
    expect(view.payouts[0]).toMatchObject({ status: 'pending', waiting: true });
  });
});

describe('why the money waits (Y2)', () => {
  it('reads receiving’s reference, a claim or return by what is live, and anything else as the platform’s', () => {
    const reasons = disputeReasons(
      'mto_1',
      [
        { ref: receivingRef('mto_1'), openedAt: at(3) },
        { ref: 'mto_1', openedAt: at(4) },
        { ref: 'tkt_9', openedAt: at(5) },
      ],
      { claimSince: null, returnSince: at(4) },
    );
    expect(reasons).toEqual([
      { reason: 'return', since: at(4) },
      { reason: 'receiving', since: at(3) },
      { reason: 'platform', since: at(5) },
    ]);
  });

  it('counts a live claim before its dispute reaches Payments', () => {
    expect(disputeReasons('mto_1', [], { claimSince: at(2), returnSince: null })).toEqual([
      { reason: 'claim', since: at(2) },
    ]);
  });
});

describe('the documents each party sees (Y3, I3)', () => {
  const docs = [
    { kind: 'supply' },
    { kind: 'credit_note' },
    { kind: 'platform_fee' },
    { kind: 'commission' },
  ];
  it('gives the buyer the goods invoice, credit notes and freight, never the commission', () => {
    expect(documentsFor('buyer', docs).map((d) => d.kind)).toEqual([
      'supply',
      'credit_note',
      'platform_fee',
    ]);
  });
  it('gives the supplier its commission invoice, never the buyer’s freight invoice', () => {
    expect(documentsFor('supplier', docs).map((d) => d.kind)).toEqual([
      'supply',
      'credit_note',
      'commission',
    ]);
  });
});

describe('the check (Y4, Y5, Y7)', () => {
  const facts = (over: Partial<CheckFacts> = {}): CheckFacts => ({
    now: at(200),
    order: { id: 'mto_1', status: 'delivered', releaseAt: at(150) },
    paid: true,
    claimLive: false,
    returns: [],
    hold: hold(),
    payouts: [],
    waits: { releaseHours: 24, payoutHours: 48, refundDays: 7 },
    ...over,
  });
  const codes = (f: CheckFacts) => findingsOf(f).map((x) => x.code);

  it('finds nothing when both agree', () => {
    expect(
      codes(facts({ order: { id: 'mto_1', status: 'delivered', releaseAt: at(190) } })),
    ).toEqual([]);
  });

  it('finds a capture Payments never held and a release Commerce never heard', () => {
    expect(codes(facts({ hold: hold({ status: 'void' }) }))).toContain('capture_missing');
    expect(codes(facts({ hold: hold({ status: 'released', releasedAt: at(160) }) }))).toContain(
      'release_missed',
    );
  });

  it('finds an undisputed release overdue past its wait, never one disputed or in a return', () => {
    expect(codes(facts())).toEqual(['release_overdue']);
    expect(codes(facts({ hold: hold({ disputes: [{ ref: 'tkt_1', openedAt: at(1) }] }) }))).toEqual(
      [],
    );
    expect(
      codes(
        facts({
          returns: [
            {
              id: 'ret_1',
              kind: 'return',
              status: 'refunding',
              refundPaise: 1n,
              refundFailureCode: null,
              refundId: null,
            },
          ],
        }),
      ),
    ).not.toContain('release_overdue');
  });

  it('finds a failed payout and one waiting past its hours', () => {
    const released = facts({
      order: { id: 'mto_1', status: 'released', releaseAt: at(150) },
      hold: hold({ status: 'released', releasedAt: at(150) }),
      payouts: [
        payout({ id: 'po_1', status: 'failed', instructedAt: at(151) }),
        payout({ id: 'po_2', status: 'instructed', createdAt: at(140) }),
        payout({ id: 'po_3', status: 'pending', createdAt: at(190) }),
      ],
    });
    expect(findingsOf(released).map((f) => [f.code, f.ref])).toEqual([
      ['payout_failed', 'po_1'],
      ['payout_waiting', 'po_2'],
    ]);
  });

  it('finds a refund Payments failed while Commerce still waits, and hands it back once (Y7)', () => {
    const ret = {
      id: 'ret_1',
      kind: 'return',
      status: 'refunding',
      refundPaise: 50_000n,
      refundFailureCode: null,
      refundId: null,
    };
    const failed = hold({ refunds: [refund({ status: 'failed', failureCode: 'BANK_DECLINED' })] });
    expect(
      codes(
        facts({
          order: { id: 'mto_1', status: 'returning', releaseAt: at(150) },
          returns: [ret],
          hold: failed,
        }),
      ),
    ).toContain('refund_failed');
    expect(stuckRefund([ret], failed)).toEqual({
      ret,
      refundId: 'rf_1',
      failureCode: 'BANK_DECLINED',
    });
    // Asked again since (a later refund pending): nothing is stuck, nothing found.
    const askedAgain = hold({
      refunds: [
        refund({ status: 'failed' }),
        refund({ id: 'rf_2', status: 'instructed', createdAt: at(5) }),
      ],
    });
    expect(stuckRefund([ret], askedAgain)).toBeNull();
    expect(
      codes(
        facts({
          order: { id: 'mto_1', status: 'returning', releaseAt: null },
          returns: [ret],
          hold: askedAgain,
        }),
      ),
    ).not.toContain('refund_failed');
    // Back to received (TD-11's recovery): not stuck any more.
    expect(stuckRefund([{ ...ret, status: 'received' }], failed)).toBeNull();
  });

  it('finds a refund overdue at the aggregator and one settled Commerce never heard', () => {
    const ret = {
      id: 'ret_1',
      kind: 'return',
      status: 'refunding',
      refundPaise: 50_000n,
      refundFailureCode: null,
      refundId: null,
    };
    const overdue = facts({
      order: { id: 'mto_1', status: 'returning', releaseAt: null },
      returns: [ret],
      hold: hold({ refunds: [refund({ createdAt: at(1) })] }),
    });
    expect(codes(overdue)).toEqual(['refund_overdue']);
    const missed = facts({
      order: { id: 'mto_1', status: 'returning', releaseAt: null },
      returns: [ret],
      hold: hold({ refunds: [refund({ status: 'completed', completedAt: at(190) })] }),
    });
    expect(findingsOf(missed).map((f) => [f.code, f.ref])).toEqual([['refund_missed', 'ret_1']]);
  });

  it('finds a claim or return without its dispute, and Commerce’s dispute left behind', () => {
    expect(
      codes(facts({ order: { id: 'mto_1', status: 'claimed', releaseAt: null }, claimLive: true })),
    ).toEqual(['dispute_missing']);
    expect(
      codes(
        facts({
          order: { id: 'mto_1', status: 'delivered', releaseAt: at(190) },
          hold: hold({ disputes: [{ ref: 'mto_1', openedAt: at(60) }] }),
        }),
      ),
    ).toEqual(['dispute_stale']);
    // A paid-out return: the hold is released, TD-11's own exception has it.
    expect(
      codes(
        facts({
          order: { id: 'mto_1', status: 'returning', releaseAt: null },
          returns: [
            {
              id: 'ret_1',
              kind: 'return',
              status: 'received',
              refundPaise: 1n,
              refundFailureCode: 'PAID_OUT',
              refundId: null,
            },
          ],
          hold: hold({ status: 'held' }),
        }),
      ),
    ).toEqual([]);
  });

  it('keeps when a finding began and was first seen, and counts the grace from the first sight (Y5)', () => {
    const first = carryForward(
      [],
      [{ code: 'dispute_missing', since: at(200), ref: 'mto_1' }],
      at(200),
    );
    expect(matured(first, at(200), 60)).toEqual([]);
    const again = carryForward(
      first,
      [{ code: 'dispute_missing', since: at(201), ref: 'mto_1' }],
      at(201),
    );
    expect(again[0]).toMatchObject({
      since: at(200).toISOString(),
      firstSeen: at(200).toISOString(),
    });
    expect(matured(again, at(201), 60)).toHaveLength(1);
    // Gone, then back: seen afresh.
    expect(
      carryForward(
        carryForward(again, [], at(250)),
        [{ code: 'dispute_missing', since: at(300), ref: 'mto_1' }],
        at(300),
      )[0]!.firstSeen,
    ).toBe(at(300).toISOString());
    expect(findingsNote(again)).toBe('Payments and the order disagree: dispute_missing (mto_1).');
  });
});

describe('the review of TD-12 (findings 1 to 4)', () => {
  const facts = (over: Partial<CheckFacts> = {}): CheckFacts => ({
    now: at(200),
    order: { id: 'mto_1', status: 'returning', releaseAt: null },
    paid: true,
    claimLive: false,
    returns: [],
    hold: hold(),
    payouts: [],
    waits: { releaseHours: 24, payoutHours: 48, refundDays: 7 },
    ...over,
  });
  const ret = (over: Partial<paymentCheckRules.CheckReturn> = {}) => ({
    id: 'ret_1',
    kind: 'return',
    status: 'refunding',
    refundPaise: 50_000n,
    refundFailureCode: null,
    refundId: 'rf_2',
    ...over,
  });

  it('judges a return’s refund by its current attempt’s id, never an earlier attempt’s (1)', () => {
    const earlierFailed = hold({
      refunds: [
        refund({ id: 'rf_1', status: 'failed', createdAt: at(140) }),
        refund({ id: 'rf_2', status: 'instructed', createdAt: at(150) }),
      ],
    });
    expect(stuckRefund([ret()], earlierFailed)).toBeNull();
    expect(findingsOf(facts({ returns: [ret()], hold: earlierFailed })).map((f) => f.code)).toEqual(
      [],
    );
    const currentFailed = hold({
      refunds: [
        refund({ id: 'rf_1', status: 'failed', createdAt: at(1) }),
        refund({ id: 'rf_2', status: 'failed', failureCode: 'NPCI', createdAt: at(2) }),
      ],
    });
    expect(stuckRefund([ret()], currentFailed)).toMatchObject({
      refundId: 'rf_2',
      failureCode: 'NPCI',
    });
  });

  it('counts the grace from the first sight even when the trouble began days ago (2)', () => {
    const stale = carryForward(
      [],
      [{ code: 'dispute_stale', since: at(-72), ref: 'mto_1' }],
      at(200),
    );
    expect(matured(stale, at(200), 60)).toEqual([]);
    expect(matured(stale, at(201), 60)).toHaveLength(1);
  });

  it('finds no missed release for a return refused because the supplier was paid (3)', () => {
    expect(
      findingsOf(
        facts({
          returns: [ret({ status: 'received', refundFailureCode: 'PAID_OUT', refundId: null })],
          hold: hold({ status: 'released', releasedAt: at(100) }),
        }),
      ).map((f) => f.code),
    ).toEqual([]);
  });

  it('keeps a duplicate payment returned out of the order’s own refunds (4)', () => {
    const view = buyerPayment({
      checkout: checkout('paid'),
      orderPaise: 200_000n,
      refunds: [refund({ kind: 'excess_payment', status: 'completed', completedAt: at(3) })],
      waiting: [],
      extrasPaise: 0n,
    });
    expect(view).toMatchObject({
      state: 'confirmed',
      refundedPaise: 0n,
      refundPendingPaise: 0n,
      duplicatePaise: 50_000n,
    });
  });
});
