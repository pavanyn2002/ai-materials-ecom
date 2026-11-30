// The materials order queue and page (materials-orders.md §3, §10): which of the seller's steps
// Ops may take in each state, the dispatch rules (C4), a claim's accepted lines and the timeline.
import { describe, expect, it } from 'vitest';
import {
  acceptedClaimLines,
  checkDispatch,
  claimLabel,
  claimReview,
  ewayBillText,
  moment,
  orderActions,
  ORDER_STATUS,
  promiseWindow,
  QUEUE_VIEWS,
  timeline,
  type OrderFacts,
} from '../src/lib/orders';

const base: OrderFacts = {
  status: 'paid',
  invoiceNumber: null,
  claim: null,
  claimRejectRequest: null,
  createdAt: '2026-10-10T04:00:00.000Z',
  confirmedAt: null,
  promisedDate: null,
  dispatchedAt: null,
  deliveredAt: null,
  acknowledgedAt: null,
  claimBy: null,
  releaseAt: null,
  releasedAt: null,
  cancelReason: null,
  cancelledBy: null,
};
const order = (change: Partial<OrderFacts>): OrderFacts => ({ ...base, ...change });
const ME = 'usr_01M4T0000000000000000STAFF';
const OTHER = 'usr_01M4T00000000000000CLAIMS2';
const openClaim = {
  status: 'open' as const,
  createdAt: '2026-10-13T05:00:00.000Z',
  decidedAt: null,
  lines: [],
};

describe('orderActions', () => {
  it('a paid order: confirm, decline or cancel', () => {
    expect(orderActions(order({ status: 'paid' }))).toEqual(['confirm', 'decline', 'cancel']);
  });

  it('a confirmed order: invoice until invoiced, dispatch, cancel', () => {
    expect(orderActions(order({ status: 'confirmed' }))).toEqual(['invoice', 'dispatch', 'cancel']);
    expect(orderActions(order({ status: 'confirmed', invoiceNumber: 'SP/26-27/0001' }))).toEqual([
      'dispatch',
      'cancel',
    ]);
  });

  it('a dispatched order: deliver or cancel (a failed delivery)', () => {
    expect(orderActions(order({ status: 'dispatched' }))).toEqual(['deliver', 'cancel']);
  });

  it('a claimed order with an open claim: resolve it', () => {
    expect(orderActions(order({ status: 'claimed', claim: openClaim }))).toEqual(['resolve']);
    expect(
      orderActions(order({ status: 'claimed', claim: { ...openClaim, status: 'accepted' } })),
    ).toEqual([]);
  });

  it('nothing for Ops to do otherwise', () => {
    for (const status of [
      'pending_payment',
      'delivered',
      'released',
      'refunding',
      'refunded',
      'cancelled',
    ] as const) {
      expect(orderActions(order({ status })), status).toEqual([]);
    }
  });
});

describe('ORDER_STATUS', () => {
  it('names every state in words', () => {
    expect(ORDER_STATUS.paid.label).toBe('Paid: waiting for the seller');
    expect(Object.keys(ORDER_STATUS)).toHaveLength(10);
  });
});

describe('QUEUE_VIEWS', () => {
  const match = (key: string, status: OrderFacts['status']) =>
    QUEUE_VIEWS.find((v) => v.key === key)!.statuses.includes(status);

  it('puts waiting orders and claims in their own views', () => {
    expect(match('waiting', 'paid')).toBe(true);
    expect(match('claims', 'claimed')).toBe(true);
    expect(match('moving', 'dispatched')).toBe(true);
    expect(match('closed', 'refunded')).toBe(true);
    expect(QUEUE_VIEWS[0]!.key).toBe('open');
    expect(match('open', 'released')).toBe(false);
  });
});

describe('checkDispatch', () => {
  it('needs the e-way bill number or a vehicle above the threshold (gst-services.md G2)', () => {
    expect(checkDispatch({ ewayBillNumber: '', vehicleNumber: '' }, true)).toEqual({
      ok: false,
      error: 'VEHICLE_REQUIRED',
    });
    expect(checkDispatch({ ewayBillNumber: ' ', vehicleNumber: '  ' }, true)).toEqual({
      ok: false,
      error: 'VEHICLE_REQUIRED',
    });
  });

  it('takes a vehicle without a number above the threshold: the platform generates the bill', () => {
    expect(checkDispatch({ ewayBillNumber: '', vehicleNumber: 'ka01ab1234' }, true)).toEqual({
      ok: true,
      body: { vehicleNumber: 'KA01AB1234' },
    });
  });

  it('refuses a malformed number or vehicle before asking for either', () => {
    expect(checkDispatch({ ewayBillNumber: '123', vehicleNumber: '' }, true)).toEqual({
      ok: false,
      error: 'eway',
    });
    expect(checkDispatch({ ewayBillNumber: '', vehicleNumber: 'K!' }, true)).toEqual({
      ok: false,
      error: 'vehicle',
    });
  });

  it('takes 12 digits, spaces allowed while typing', () => {
    expect(checkDispatch({ ewayBillNumber: '1234 5678 9012', vehicleNumber: '' }, true)).toEqual({
      ok: true,
      body: { ewayBillNumber: '123456789012' },
    });
    expect(checkDispatch({ ewayBillNumber: '12345', vehicleNumber: '' }, false)).toEqual({
      ok: false,
      error: 'eway',
    });
  });

  it('dispatches below the threshold without one, with an optional vehicle', () => {
    expect(checkDispatch({ ewayBillNumber: '', vehicleNumber: ' ka01ab1234 ' }, false)).toEqual({
      ok: true,
      body: { vehicleNumber: 'KA01AB1234' },
    });
    expect(checkDispatch({ ewayBillNumber: '', vehicleNumber: 'K!' }, false)).toEqual({
      ok: false,
      error: 'vehicle',
    });
  });
});

describe('ewayBillText', () => {
  const none = {
    ewayBillNumber: null,
    ewayBillRequired: false,
    ewayBillGenerated: false,
    ewayBillValidUntil: null,
  };

  it('says whether one is needed before dispatch', () => {
    expect(ewayBillText(none)).toBe('Not needed');
    expect(ewayBillText({ ...none, ewayBillRequired: true })).toMatch(
      /^Needed at dispatch.*generated from the vehicle$/,
    );
    expect(ewayBillText({ ...none, ewayBillRequired: true, deliveryMode: 'platform' })).toBe(
      'Needed (above the e-way bill threshold): the carrier makes it',
    );
  });

  it('names a generated bill and its validity in IST', () => {
    expect(
      ewayBillText({
        ...none,
        ewayBillRequired: true,
        ewayBillNumber: '123456789012',
        ewayBillGenerated: true,
        ewayBillValidUntil: '2026-10-20T06:00:00.000Z',
      }),
    ).toBe(`123456789012 · generated by us, valid until ${moment('2026-10-20T06:00:00.000Z')}`);
  });

  it('names the seller’s own number, or the carrier’s', () => {
    const own = { ...none, ewayBillRequired: true, ewayBillNumber: '123456789012' };
    expect(ewayBillText(own)).toBe('123456789012 · the seller’s own');
    expect(ewayBillText({ ...own, deliveryMode: 'platform' })).toBe('123456789012 · the carrier’s');
  });
});

describe('acceptedClaimLines', () => {
  const claimed = [
    { lineNo: 1, quantity: 4 },
    { lineNo: 2, quantity: 1 },
  ];

  it('takes what Ops accept per line, leaving out zeros', () => {
    expect(acceptedClaimLines(claimed, { 1: '2', 2: '0' })).toEqual({
      ok: true,
      lines: [{ lineNo: 1, quantity: 2 }],
    });
  });

  it('never more than was claimed', () => {
    expect(acceptedClaimLines(claimed, { 1: '5', 2: '1' })).toEqual({
      ok: false,
      error: 'claim_lines',
    });
  });

  it('whole numbers only, and at least one', () => {
    expect(acceptedClaimLines(claimed, { 1: '1.5' })).toEqual({ ok: false, error: 'claim_lines' });
    expect(acceptedClaimLines(claimed, { 1: '0', 2: '' })).toEqual({
      ok: false,
      error: 'claim_lines',
    });
  });
});

describe('promiseWindow', () => {
  it('runs from today to 60 days on, in IST', () => {
    // 20:00 UTC is 01:30 the next day in IST.
    expect(promiseWindow(new Date('2026-10-16T20:00:00Z'))).toEqual({
      min: '2026-10-17',
      max: '2026-12-16',
    });
  });
});

describe('timeline', () => {
  it('shows what happened and what is next, in order', () => {
    const steps = timeline(
      order({
        status: 'delivered',
        confirmedAt: '2026-10-10T06:00:00.000Z',
        promisedDate: '2026-10-12',
        dispatchedAt: '2026-10-11T06:00:00.000Z',
        deliveredAt: '2026-10-12T06:00:00.000Z',
        claimBy: '2026-10-14T06:00:00.000Z',
        releaseAt: '2026-10-19T06:00:00.000Z',
      }),
    );
    expect(steps.map((s) => [s.label, s.done])).toEqual([
      ['Paid', true],
      ['Confirmed', true],
      ['Dispatched', true],
      ['Delivered', true],
      ['Claims close', false],
      ['Release to the seller', false],
    ]);
    expect(steps[1]?.detail).toBe('Promised for 12 Oct 2026');
  });

  it('shows a claim and its decision', () => {
    const steps = timeline(
      order({
        status: 'delivered',
        deliveredAt: '2026-10-12T06:00:00.000Z',
        claim: { ...openClaim, status: 'rejected', decidedAt: '2026-10-14T06:00:00.000Z' },
      }),
    );
    expect(steps.map((s) => s.label)).toContain('Claim raised');
    expect(steps.find((s) => s.label === 'Claim decided')?.detail).toBe('Rejected');
  });

  it('closes claims at the release until the customer confirms receipt (SVC-5)', () => {
    const delivered = {
      status: 'delivered' as const,
      deliveredAt: '2026-10-12T06:00:00.000Z',
      claimBy: '2026-10-19T06:00:00.000Z',
      releaseAt: '2026-10-19T06:00:00.000Z',
    };
    const waiting = timeline(order(delivered));
    expect(waiting.find((s) => s.label === 'Claims close')?.detail).toBe(
      'At the release, unless the customer confirms receipt first',
    );
    expect(waiting.map((s) => s.label)).not.toContain('Customer confirmed receipt');
    const confirmed = timeline(
      order({
        ...delivered,
        acknowledgedAt: '2026-10-13T06:00:00.000Z',
        claimBy: '2026-10-15T06:00:00.000Z',
      }),
    );
    expect(confirmed.map((s) => [s.label, s.done])).toEqual([
      ['Paid', true],
      ['Delivered', true],
      ['Customer confirmed receipt', true],
      ['Claims close', false],
      ['Release to the seller', false],
    ]);
    expect(confirmed.find((s) => s.label === 'Claims close')?.detail).toBe(
      '48 hours after the customer confirmed receipt',
    );
  });

  it('shows a rejection that waits for a second Ops member (SVC-8)', () => {
    const steps = timeline(
      order({
        status: 'claimed',
        deliveredAt: '2026-10-12T06:00:00.000Z',
        claim: openClaim,
        claimRejectRequest: { requestedBy: ME, requestedAt: '2026-10-14T06:00:00.000Z', note: 'x' },
      }),
    );
    expect(steps.find((s) => s.label === 'Rejection asked for')).toMatchObject({
      at: '2026-10-14T06:00:00.000Z',
      detail: 'Waiting for a second Ops member',
    });
  });

  it('ends with the cancellation and who made it', () => {
    const steps = timeline(
      order({ status: 'refunding', cancelReason: 'Out of stock', cancelledBy: 'seller' }),
    );
    expect(steps.at(-1)).toMatchObject({
      label: 'Cancelled',
      done: true,
      detail: 'By the seller: Out of stock',
    });
  });

  it('marks a pending order as not paid yet, and a released one as paid out', () => {
    expect(timeline(order({ status: 'pending_payment' }))[0]).toMatchObject({
      label: 'Waiting for payment',
      done: false,
    });
    const released = timeline(
      order({
        status: 'released',
        deliveredAt: '2026-10-01T06:00:00.000Z',
        releaseAt: '2026-10-08T06:00:00.000Z',
        releasedAt: '2026-10-08T06:00:00.000Z',
      }),
    );
    expect(released.at(-1)).toMatchObject({ label: 'Released to the seller', done: true });
  });
});

describe('claimReview (SVC-8)', () => {
  const claimed = (requestedBy?: string) =>
    order({
      status: 'claimed',
      claim: openClaim,
      claimRejectRequest: requestedBy
        ? { requestedBy, requestedAt: '2026-10-14T06:00:00.000Z', note: 'Boxes intact' }
        : null,
    });

  it('offers accepting or asking to reject while nothing waits', () => {
    expect(claimReview(claimed(), ME, true)).toBe('decide');
    expect(claimLabel(claimed())).toBe('Open: Ops to decide');
  });

  it('offers approving or declining a rejection someone else asked for', () => {
    expect(claimReview(claimed(OTHER), ME, true)).toBe('approve');
    expect(claimLabel(claimed(OTHER))).toBe('Rejection asked for: a second Ops member to approve');
  });

  it('never offers the one who asked an approval of their own request', () => {
    expect(claimReview(claimed(ME), ME, true)).toBe('own');
    expect(claimReview(claimed(ME), ME, false)).toBe('own');
  });

  it('shows the claim only to roles that cannot decide, and nothing once decided', () => {
    expect(claimReview(claimed(OTHER), ME, false)).toBe('view');
    expect(claimReview(claimed(), ME, false)).toBe('view');
    const rejected = order({
      status: 'delivered',
      claim: { ...openClaim, status: 'rejected' },
      claimRejectRequest: {
        requestedBy: OTHER,
        requestedAt: '2026-10-14T06:00:00.000Z',
        note: 'x',
      },
    });
    expect(claimReview(rejected, ME, true)).toBeNull();
    expect(claimLabel(rejected)).toBe('Rejected');
    expect(claimLabel(order({}))).toBeNull();
  });
});
