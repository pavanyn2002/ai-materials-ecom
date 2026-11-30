// Marketplace orders (marketplace-operations.md §4.1, §9; marketplace-orders.md §3, §4): the
// exceptions board, the orders list, the steps Ops may take, the timelines and the accept form.
import { describe, expect, it } from 'vitest';
import {
  counterPickupText,
  dueText,
  EXCEPTION_KIND,
  EXCEPTION_KINDS,
  exceptionRow,
  exceptionSections,
  isMarketplaceStatus,
  MARKETPLACE_STATUS,
  MARKETPLACE_STATUSES,
  marketplaceActions,
  orderSteps,
  pickupCodeView,
  readAcceptance,
  RETURN_REASON,
  RETURN_STATUS,
  returnActions,
  sellerClaimReview,
  sellerOrderRow,
  SAMPLE_REFUND_CLOSED,
  SAMPLE_REFUND_STATUS,
  shipmentStatus,
  trackingSteps,
  VEHICLE,
  type MarketplaceStatus,
  type OrderException,
  type OrderReturn,
  type SellerOrder,
  type Shipment,
} from '../src/lib/marketplace';
import { errorText, noticeText } from '../src/lib/messages';
import { calendarDay, moment } from '../src/lib/orders';

const NOW = new Date('2026-10-18T06:30:00Z'); // 12:00 IST
const ORDER_ID = 'mto_01JZ0000000000000000000001';

const exception = (over: Partial<OrderException> = {}): OrderException => ({
  orderId: ORDER_ID,
  checkoutId: 'chk_01JZ0000000000000000000001',
  sellerOrgId: 'org_01JZ0000000000000000000001',
  sellerName: 'Shree Tiles',
  customerId: 'usr_01JZ0000000000000000000001',
  status: 'dispatched',
  kinds: ['late'],
  since: '2026-10-15T06:30:00Z',
  acceptBy: null,
  promisedDate: '2026-10-16',
  amountPaise: '1180000',
  shipmentId: 'shp_01JZ0000000000000000000001',
  note: null,
  ...over,
});

const order = (over: Partial<SellerOrder> = {}): SellerOrder => ({
  id: ORDER_ID,
  checkoutId: 'chk_01JZ0000000000000000000001',
  status: 'paid',
  seller: { orgId: 'org_01JZ0000000000000000000001', name: 'Shree Tiles' },
  deliveryMode: 'platform',
  sample: false,
  city: 'Bengaluru',
  pincode: '560001',
  lines: [
    {
      lineNo: 1,
      listItemId: null,
      variantId: 'var_01JZ0000000000000000000001',
      sku: 'TILE-600-WHT',
      description: 'Vitrified tile 600 mm, white',
      hsn: '6907',
      unit: 'BOX',
      quantity: 4,
      unitPricePaise: '250000',
      taxablePaise: '1000000',
      gstRateBps: 1800,
      gstPaise: '180000',
      totalPaise: '1180000',
      sample: false,
      returnable: true,
    },
  ],
  money: {
    taxablePaise: '1000000',
    gstPaise: '180000',
    goodsPaise: '1180000',
    freightPaise: '20000',
    freightGstRateBps: 1800,
    freightGstPaise: '3600',
    totalPaise: '1203600',
    promotionPaise: '0',
    interstate: false,
  },
  ewayBillRequired: false,
  promisedDate: null,
  wantedBy: null,
  acceptBy: '2026-10-19T06:30:00Z',
  acceptedAt: null,
  invoiceNumber: null,
  ewayBillNumber: null,
  ewayBillValidUntil: null,
  ewayBillGenerated: false,
  dispatchedAt: null,
  deliveredAt: null,
  acknowledgedAt: null,
  releaseAt: null,
  claimBy: null,
  returnBy: null,
  releasedAt: null,
  cancelReason: null,
  cancelledBy: null,
  shipment: null,
  pickupCode: null,
  counterPickup: null,
  claim: null,
  return: null,
  createdAt: '2026-10-18T06:00:00Z',
  location: null,
  site: null,
  siteNote: null,
  receivedBy: null,
  proofPhotoIds: [],
  release: null,
  releaseState: null,
  payouts: [],
  invoices: [],
  evidence: null,
  customerId: 'usr_01JZ0000000000000000000001',
  addressId: 'adr_01JZ0000000000000000000001',
  intentId: 'pi_01JZ0000000000000000000001',
  holdId: 'hold_01JZ0000000000000000000001',
  invoiceId: null,
  creditNoteId: null,
  shipmentId: null,
  claimPhotoIds: [],
  claimRejectRequest: null,
  claimDecidedBy: null,
  returnPhotoIds: [],
  sampleRefunds: [],
  ...over,
});

const aReturn = (over: Partial<OrderReturn> = {}): OrderReturn => ({
  id: 'ret_01JZ0000000000000000000001',
  kind: 'return',
  status: 'requested',
  reason: 'damaged',
  outcome: 'refund',
  lines: [{ lineNo: 1, quantity: 1 }],
  refundPaise: '295000',
  contributionPaise: '0',
  pickup: null,
  receivedAt: null,
  refundRequestedAt: null,
  refundedAt: null,
  replacedAt: null,
  settledAt: null,
  withdrawnAt: null,
  createdAt: '2026-10-17T06:30:00Z',
  ...over,
});

const claim = (status: NonNullable<SellerOrder['claim']>['status'] = 'open') => ({
  id: 'moc_01JZ0000000000000000000001',
  status,
  description: 'Two tiles cracked',
  lines: [{ lineNo: 1, quantity: 2 }],
  refundPaise: null,
  contributionPaise: '0',
  decisionNote: null,
  decidedAt: status === 'open' ? null : '2026-10-17T10:00:00Z',
  createdAt: '2026-10-16T10:00:00Z',
});

describe('states', () => {
  it('words every marketplace state, the return under way among them', () => {
    expect(MARKETPLACE_STATUS.returning).toEqual({ label: 'Return under way', tone: 'warning' });
    expect(MARKETPLACE_STATUS.paid.label).toBe('Paid: waiting for the seller');
    expect(MARKETPLACE_STATUSES).toHaveLength(11);
    expect(isMarketplaceStatus('returning')).toBe(true);
    for (const bad of ['', 'lapsed', 'toString']) expect(isMarketplaceStatus(bad), bad).toBe(false);
  });

  it('words returns and their reasons', () => {
    expect(RETURN_STATUS.picked_up.label).toMatch(/on its way back/);
    expect(RETURN_REASON.not_as_described).toBe('Not as described');
  });
});

describe('exceptions board', () => {
  it('has §4.1’s kinds in its order, each with words and what to do', () => {
    expect(EXCEPTION_KINDS).toEqual([
      'acceptance_due',
      'late',
      'delivery_failed',
      'proof_pending',
      'pickup_unconfirmed',
      'returned_to_seller',
      'damage',
      'return_stuck',
    ]);
    expect(Object.keys(EXCEPTION_KIND).sort()).toEqual([...EXCEPTION_KINDS].sort());
    expect(EXCEPTION_KIND.pickup_unconfirmed.hint).toMatch(/pickup code/);
    expect(EXCEPTION_KIND.delivery_failed.hint).toMatch(/Call the customer/);
    expect(EXCEPTION_KIND.return_stuck.hint).toMatch(/7 days/);
    expect(EXCEPTION_KIND.acceptance_due.hint).toMatch(/4 hours/);
  });

  it('says when an order is due: the accept-by for acceptance, else the promise', () => {
    const acceptBy = '2026-10-18T09:00:00Z';
    expect(dueText({ acceptBy, promisedDate: null }, 'acceptance_due')).toBe(
      `Accept by ${moment(acceptBy)}`,
    );
    expect(dueText({ acceptBy, promisedDate: '2026-10-16' }, 'late')).toBe(
      `Promised ${calendarDay('2026-10-16')}`,
    );
    expect(dueText({ acceptBy: null, promisedDate: '2026-10-16' }, 'acceptance_due')).toMatch(
      /^Promised/,
    );
    expect(dueText({ acceptBy, promisedDate: null }, 'damage')).toMatch(/^Accept by/);
    expect(dueText({ acceptBy: null, promisedDate: null }, 'damage')).toBe('—');
  });

  it('maps an exception to a row, naming the other kinds it is in', () => {
    const e = exception({
      kinds: ['late', 'delivery_failed'],
      note: 'Customer not reachable',
      status: 'dispatched',
    });
    expect(exceptionRow(e, 'delivery_failed', NOW)).toEqual({
      id: `delivery_failed:${ORDER_ID}`,
      orderId: ORDER_ID,
      seller: 'Shree Tiles',
      statusLabel: 'Dispatched',
      tone: 'info',
      alsoIn: ['Late'],
      since: moment('2026-10-15T06:30:00Z'),
      age: '3d',
      due: `Promised ${calendarDay('2026-10-16')}`,
      amount: '₹11,800.00',
      note: 'Customer not reachable',
      shipmentId: 'shp_01JZ0000000000000000000001',
    });
  });

  it('puts each order in every kind it is in, in §4.1’s order, keeping core-api’s order', () => {
    const a = exception({ orderId: 'mto_A', kinds: ['damage', 'late'] });
    const b = exception({ orderId: 'mto_B', kinds: ['late'] });
    const sections = exceptionSections([a, b], NOW);
    expect(sections.map((s) => s.kind)).toEqual(EXCEPTION_KINDS);
    const byKind = Object.fromEntries(sections.map((s) => [s.kind, s.rows.map((r) => r.orderId)]));
    expect(byKind).toMatchObject({
      late: ['mto_A', 'mto_B'],
      damage: ['mto_A'],
      proof_pending: [],
    });
    expect(sections[1]).toMatchObject({ label: 'Late', tone: 'warning' });
  });
});

describe('orders list', () => {
  it('maps an order to a row', () => {
    expect(sellerOrderRow(order({ status: 'confirmed', promisedDate: '2026-10-21' }))).toEqual({
      id: ORDER_ID,
      sample: false,
      seller: 'Shree Tiles',
      place: 'Bengaluru 560001',
      statusLabel: 'Confirmed by the seller',
      tone: 'info',
      lines: '1 line',
      amount: '₹12,036.00',
      placed: moment('2026-10-18T06:00:00Z'),
      promised: calendarDay('2026-10-21'),
    });
    const two = order({ lines: [...order().lines, { ...order().lines[0]!, lineNo: 2 }] });
    expect(sellerOrderRow(two)).toMatchObject({ lines: '2 lines', promised: '—' });
  });

  it('badges an order of samples and counts its samples (samples.md §4)', () => {
    const samples = order({
      sample: true,
      lines: [1, 2, 3].map((n) => ({
        ...order().lines[0]!,
        lineNo: n,
        quantity: 1,
        unit: 'PCS',
        sample: true,
        returnable: false,
      })),
    });
    expect(sellerOrderRow(samples)).toMatchObject({ sample: true, lines: '3 samples' });
    expect(SAMPLE_REFUND_STATUS.refunded).toEqual({ label: 'Refunded to source', tone: 'success' });
    expect(SAMPLE_REFUND_STATUS.waiting.label).toBe('Waiting for the product’s order');
    // samples.md S7–S9: the final states say why no fee goes back.
    expect(SAMPLE_REFUND_STATUS.not_qualifying.label).toBe('Does not qualify');
    expect(SAMPLE_REFUND_STATUS.not_refundable.label).toBe('Nothing left to refund');
    expect(SAMPLE_REFUND_CLOSED.seller_member).toBe(
      'The customer belongs to the selling organisation',
    );
  });
});

describe('the steps Ops may take', () => {
  it('accept, decline or cancel a paid order; cancel before dispatch', () => {
    const expected: Partial<Record<MarketplaceStatus, string[]>> = {
      pending_payment: [],
      paid: ['accept', 'decline', 'cancel'],
      confirmed: ['cancel'],
      dispatched: [],
      delivered: [],
      claimed: [],
      returning: [],
      refunding: [],
    };
    for (const [status, actions] of Object.entries(expected)) {
      const facts = { status: status as MarketplaceStatus, deliveryMode: 'platform' as const };
      expect(marketplaceActions(facts), status).toEqual(actions);
    }
  });

  it('lets Ops cancel a seller’s own delivery until it is delivered (Q7), not a carrier’s (§9 Q3)', () => {
    expect(marketplaceActions({ status: 'dispatched', deliveryMode: 'seller' })).toEqual([
      'cancel',
    ]);
    expect(marketplaceActions({ status: 'dispatched', deliveryMode: 'platform' })).toEqual([]);
  });

  it('lets Ops cancel a pickup the buyer never came for (trade-extras.md §7)', () => {
    expect(marketplaceActions({ status: 'dispatched', deliveryMode: 'pickup' })).toEqual([
      'cancel',
    ]);
    expect(marketplaceActions({ status: 'delivered', deliveryMode: 'pickup' })).toEqual([]);
  });

  it('decides a claim only on a claimed order with it open, never one’s own rejection', () => {
    const claimed = order({ status: 'claimed', claim: claim() });
    expect(sellerClaimReview(claimed, 'usr_me', true)).toBe('decide');
    expect(sellerClaimReview(claimed, 'usr_me', false)).toBe('view');
    const asked = {
      ...claimed,
      claimRejectRequest: { requestedBy: 'usr_me', requestedAt: NOW.toISOString(), note: 'No' },
    };
    expect(sellerClaimReview(asked, 'usr_me', true)).toBe('own');
    expect(sellerClaimReview(asked, 'usr_other', true)).toBe('approve');
    expect(sellerClaimReview(order({ status: 'returning' }), 'usr_me', true)).toBeNull();
    expect(sellerClaimReview(order({ status: 'delivered' }), 'usr_me', true)).toBeNull();
  });

  it('withdraws a return before pickup, and records it received until it is', () => {
    expect(returnActions(null)).toEqual([]);
    expect(returnActions(aReturn({ status: 'requested' }))).toEqual(['withdraw', 'received']);
    expect(returnActions(aReturn({ status: 'picked_up' }))).toEqual(['received']);
    for (const status of ['received', 'refunding', 'refunded', 'withdrawn'] as const) {
      expect(returnActions(aReturn({ status })), status).toEqual([]);
    }
  });
});

describe('readAcceptance', () => {
  it('needs no date for the carrier: its booking sets the promise', () => {
    expect(readAcceptance('platform', '', NOW)).toEqual({ ok: true, body: {} });
    expect(readAcceptance('platform', 'garbage', NOW)).toEqual({ ok: true, body: {} });
  });

  it('takes a seller’s own promise from today (IST) to 60 days on', () => {
    expect(readAcceptance('seller', ' 2026-10-18 ', NOW)).toEqual({
      ok: true,
      body: { promisedDate: '2026-10-18' },
    });
    expect(readAcceptance('seller', '2026-12-17', NOW).ok).toBe(true);
    for (const bad of ['', '2026-10-17', '2026-12-18', '18/10/2026']) {
      expect(readAcceptance('seller', bad, NOW), bad).toEqual({ ok: false, error: 'date' });
    }
  });
});

describe('pickup orders (trade-extras.md E4)', () => {
  it('needs no date to accept a pickup, but checks one the seller promises', () => {
    expect(readAcceptance('pickup', ' ', NOW)).toEqual({ ok: true, body: {} });
    expect(readAcceptance('pickup', '2026-10-20', NOW)).toEqual({
      ok: true,
      body: { promisedDate: '2026-10-20' },
    });
    expect(readAcceptance('pickup', '2026-10-17', NOW)).toEqual({ ok: false, error: 'date' });
  });

  it('words the code at the counter, and nothing for a delivered order', () => {
    const code = { attemptsLeft: 5, issuesLeft: 4, pickedUpAt: null };
    expect(counterPickupText(null, 'paid')).toBeNull();
    expect(counterPickupText({ ...code, state: 'not_issued' }, 'confirmed')).toBe(
      'Not ready yet: no code issued',
    );
    // Marked ready, but its first code was not sent.
    expect(counterPickupText({ ...code, state: 'not_issued' }, 'dispatched')).toBe(
      'Ready, but no code sent yet: the seller marks it ready again to send it',
    );
    expect(counterPickupText({ ...code, state: 'active' }, 'dispatched')).toBe(
      'Code with the buyer: 5 tries, 4 new codes left',
    );
    expect(counterPickupText({ ...code, state: 'locked' }, 'dispatched')).toContain('4 left');
    expect(
      counterPickupText(
        { ...code, state: 'picked_up', pickedUpAt: '2026-10-18T06:30:00Z' },
        'delivered',
      ),
    ).toBe(`Collected ${moment('2026-10-18T06:30:00Z')}`);
  });
});

describe('shipments', () => {
  it('words a shipment’s state, and one it does not know', () => {
    expect(shipmentStatus('failed')).toEqual({ label: 'Delivery failed', tone: 'danger' });
    expect(shipmentStatus('lost_in_transit')).toEqual({
      label: 'Lost in transit',
      tone: 'neutral',
    });
  });

  it('lists the carrier’s tracking oldest first, with where and the carrier’s note', () => {
    const event = (status: Shipment['timeline'][number]['status'], at: string, note?: string) => ({
      status,
      at,
      location: status === 'failed' ? 'Indiranagar' : null,
      note: note ?? null,
      via: 'webhook' as const,
      outcome: 'applied' as const,
    });
    const steps = trackingSteps([
      event('failed', '2026-10-17T09:00:00Z', 'Door locked'),
      event('picked_up', '2026-10-16T09:00:00Z'),
    ]);
    expect(steps).toEqual([
      { label: 'Picked up', at: '2026-10-16T09:00:00Z', done: true },
      {
        label: 'Delivery attempt failed',
        at: '2026-10-17T09:00:00Z',
        done: true,
        detail: 'Indiranagar · Door locked',
      },
    ]);
  });
});

describe('orderSteps', () => {
  it('shows a paid order waiting to be accepted by its time', () => {
    expect(orderSteps(order()).map((s) => [s.label, s.done])).toEqual([
      ['Paid', true],
      ['Accept by', false],
    ]);
    expect(orderSteps(order({ status: 'pending_payment' }))[0]).toMatchObject({
      label: 'Waiting for payment',
      done: false,
    });
  });

  it('tells a delivered order’s story with its return and the release to come', () => {
    const steps = orderSteps(
      order({
        status: 'returning',
        acceptedAt: '2026-10-10T06:00:00Z',
        promisedDate: '2026-10-12',
        dispatchedAt: '2026-10-11T06:00:00Z',
        deliveredAt: '2026-10-12T06:00:00Z',
        acknowledgedAt: '2026-10-12T08:00:00Z',
        releaseAt: '2026-10-19T06:00:00Z',
        return: aReturn({ status: 'received', receivedAt: '2026-10-18T05:00:00Z' }),
      }),
    );
    expect(steps.map((s) => s.label)).toEqual([
      'Paid',
      'Accepted',
      'Dispatched',
      'Delivered',
      'Customer confirmed receipt',
      'Return asked for',
      'Goods received back',
      'Release to the seller',
    ]);
    expect(steps[1]!.detail).toBe(`Promised for ${calendarDay('2026-10-12')}`);
    expect(steps[5]!.detail).toBe('Damaged, for a refund');
    expect(steps.at(-1)!.done).toBe(false);
  });

  it('shows a claim raised and its decision (one return or one claim per order)', () => {
    const claimed = orderSteps(
      order({ status: 'delivered', deliveredAt: '2026-10-15T06:00:00Z', claim: claim('rejected') }),
    );
    expect(claimed.map((s) => [s.label, s.detail])).toEqual([
      ['Paid', undefined],
      ['Delivered', undefined],
      ['Claim raised', undefined],
      ['Claim decided', 'Rejected'],
    ]);
    expect(orderSteps(order({ status: 'claimed', claim: claim() })).at(-1)!.label).toBe(
      'Claim raised',
    );
  });

  it('shows a release made, and who cancelled and why', () => {
    const released = orderSteps(
      order({
        status: 'released',
        deliveredAt: '2026-10-01T06:00:00Z',
        releasedAt: '2026-10-08T06:00:00Z',
      }),
    );
    expect(released.at(-1)).toMatchObject({ label: 'Released to the seller', done: true });
    const cancelled = orderSteps(
      order({ status: 'refunding', cancelledBy: 'staff', cancelReason: 'Customer asked' }),
    );
    expect(cancelled.at(-1)).toEqual({
      label: 'Cancelled',
      at: null,
      done: true,
      detail: 'By Ops: Customer asked',
    });
    const bySystem = orderSteps(order({ status: 'refunding', cancelledBy: 'system' }));
    expect(bySystem.at(-1)!.detail).toBe('By the system');
    const replaced = orderSteps(
      order({
        return: aReturn({
          outcome: 'replace',
          status: 'withdrawn',
          withdrawnAt: '2026-10-18T05:00:00Z',
        }),
      }),
    );
    expect(replaced.map((s) => s.label)).toContain('Return withdrawn');
  });
});

describe('words for Ops', () => {
  it('has a notice for each step and the refusals the steps can meet', () => {
    for (const code of [
      'order_accepted',
      'order_declined',
      'order_cancelled',
      'return_withdrawn',
      'return_received',
      'order_noted',
    ]) {
      expect(noticeText(code), code).toBeDefined();
    }
    expect(errorText('ACCEPT_WINDOW_CLOSED')).toMatch(/time to accept has passed/);
    expect(errorText('ORDER_DISPATCHED')).toMatch(/cannot be cancelled/);
    expect(errorText('RETURN_PICKED_UP')).toMatch(/already collected/);
    expect(errorText('NOTE_INVALID')).toMatch(/3 to 1,000/);
    expect(errorText('LOGISTICS_UNAVAILABLE')).toMatch(/carrier/);
  });
});

describe("the driver's pickup code and the vehicle (pickup-otp.md)", () => {
  const code = (over: Partial<Shipment['pickupCode']> = {}): Shipment['pickupCode'] => ({
    required: true,
    state: 'active',
    expiresAt: '2026-10-19T18:30:00Z',
    attemptsLeft: 5,
    issuesLeft: 4,
    confirmedAt: null,
    ...over,
  });

  it('shows nothing for a pickup without a code', () => {
    expect(pickupCodeView(code({ required: false, state: 'not_required' }), NOW)).toBeNull();
  });

  it('lets Ops enter a code a seller reads out while it is good, or send a new one', () => {
    expect(pickupCodeView(code(), NOW)).toMatchObject({
      tone: 'info',
      canEnter: true,
      canRenew: true,
    });
    expect(pickupCodeView(code(), NOW)!.text).toContain(moment('2026-10-19T18:30:00Z'));
    expect(pickupCodeView(code({ state: 'expired' }), NOW)).toMatchObject({
      text: 'Expired',
      canEnter: false,
      canRenew: true,
    });
    // Past its expiry since core-api answered.
    expect(pickupCodeView(code(), new Date('2026-10-20T00:00:00Z'))!.canEnter).toBe(false);
    expect(pickupCodeView(code({ state: 'locked', issuesLeft: 0 }), NOW)).toMatchObject({
      tone: 'danger',
      canEnter: false,
      canRenew: false,
    });
  });

  it('says when the goods were handed over against the code', () => {
    expect(
      pickupCodeView(code({ state: 'confirmed', confirmedAt: '2026-10-18T05:00:00Z' }), NOW),
    ).toEqual({
      text: `Handed over against the code, ${moment('2026-10-18T05:00:00Z')}`,
      tone: 'success',
      canEnter: false,
      canRenew: false,
    });
  });

  it('names every vehicle class', () => {
    expect(VEHICLE).toEqual({
      two_wheeler: 'Two-wheeler',
      three_wheeler: 'Three-wheeler',
      mini_truck: 'Mini truck',
      pickup_truck: 'Pickup truck',
      truck: 'Truck',
    });
  });
});
