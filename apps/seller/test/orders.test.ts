// The seller's orders (seller-hub.md §9 Q9): states in words, the time left to accept, the queue's
// groups, what an order offers the seller (owners act, members read), the forms' readers, the
// packing slip's ship-to rule, the payout's lines, and the pickup contact on a location.
import { describe, expect, it } from 'vitest';
import { moment } from '../src/lib/format';
import { payoutText, releaseLines, releaseNotes } from '../src/lib/money';
import {
  acceptWindow,
  allowedSteps,
  cappedNote,
  DELIVERY_TEXT,
  deliveryFrom,
  dispatchFrom,
  ewayBillText,
  groupOrders,
  ORDER_STATUS,
  orderStatus,
  ORDERS_CAP,
  projectSteps,
  promiseBounds,
  promisedDateFrom,
  reasonFrom,
  RETURN_REASON_TEXT,
  returnText,
  returnTitle,
  shipTo,
  type SellerOrder,
} from '../src/lib/orders';
import { pickupContactFrom } from '../src/lib/pickup';

const NOW = new Date('2026-10-17T06:00:00.000Z');
const ULID = (c: string) => c.repeat(26);
const MEDIA = (c: string) => `med_${ULID(c)}`;

function order(overrides: Partial<SellerOrder> = {}): SellerOrder {
  return {
    id: `mto_${ULID('1')}`,
    checkoutId: `chk_${ULID('1')}`,
    status: 'paid',
    seller: { orgId: `org_${ULID('A')}`, name: 'Kaveri Supplies' },
    deliveryMode: 'platform',
    sample: false,
    city: 'Bengaluru',
    pincode: '560038',
    lines: [
      {
        lineNo: 1,
        listItemId: null,
        variantId: `var_${ULID('1')}`,
        sku: 'TILE-600',
        description: 'Statuario tile 600 x 600',
        hsn: '69072100',
        unit: 'BOX',
        quantity: 4,
        unitPricePaise: '100000',
        taxablePaise: '400000',
        gstRateBps: 1800,
        gstPaise: '72000',
        totalPaise: '472000',
        sample: false,
        returnable: true,
      },
    ],
    money: {
      taxablePaise: '400000',
      gstPaise: '72000',
      goodsPaise: '472000',
      freightPaise: '20000',
      freightGstRateBps: 1800,
      freightGstPaise: '3600',
      totalPaise: '495600',
      promotionPaise: '0',
      interstate: false,
    },
    ewayBillRequired: false,
    promisedDate: null,
    wantedBy: null,
    acceptBy: '2026-10-18T05:00:00.000Z',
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
    counterPickup: null,
    shipment: null,
    claim: null,
    return: null,
    createdAt: '2026-10-17T05:00:00.000Z',
    pickupCode: null,
    location: { id: `slo_${ULID('1')}`, code: 'BLR-1', name: 'Hosur Road' },
    site: null,
    siteNote: null,
    receivedBy: null,
    proofPhotoIds: [],
    release: null,
    releaseState: null,
    payouts: [],
    invoices: [],
    evidence: null,
    ...overrides,
  };
}

describe('an order in the seller’s words', () => {
  it('names every state with a tone', () => {
    expect(Object.keys(ORDER_STATUS)).toHaveLength(11);
    expect(ORDER_STATUS.paid).toEqual({ label: 'New: accept or decline', tone: 'you' });
  });

  it('counts down the 24 hours to accept, closing in the last two', () => {
    expect(acceptWindow('2026-10-17T11:30:00.000Z', NOW)).toEqual({
      state: 'open',
      text: '5 h 30 min left to accept',
    });
    expect(acceptWindow('2026-10-17T07:15:00.000Z', NOW)).toEqual({
      state: 'closing',
      text: '1 h 15 min left to accept',
    });
    expect(acceptWindow('2026-10-17T06:20:00.000Z', NOW)?.text).toBe('20 min left to accept');
    expect(acceptWindow(NOW.toISOString(), NOW)?.state).toBe('closed');
    expect(acceptWindow(null, NOW)).toBeNull();
  });

  it('groups the queue, leaving out empty groups', () => {
    const groups = groupOrders([
      order({ id: 'a', status: 'paid' }),
      order({ id: 'b', status: 'dispatched' }),
      order({ id: 'c', status: 'returning' }),
      order({ id: 'd', status: 'released' }),
    ]);
    expect(groups.map((g) => [g.key, g.orders.map((o) => o.id)])).toEqual([
      ['accept', ['a']],
      ['way', ['b']],
      ['delivered', ['c']],
      ['closed', ['d']],
    ]);
  });

  it('says under a full list that older closed orders are not listed', () => {
    expect(cappedNote(199, 'shop orders')).toBeNull();
    expect(cappedNote(ORDERS_CAP, 'shop orders')).toBe(
      'Showing 200 shop orders: those still open first, then the newest. Older closed ones are not listed.',
    );
  });
});

describe('what an order offers the seller', () => {
  it('accepts and declines a paid order within the window; owners only', () => {
    expect(allowedSteps(order(), NOW, true)).toMatchObject({
      accept: true,
      decline: true,
      cancel: false,
    });
    expect(allowedSteps(order({ acceptBy: NOW.toISOString() }), NOW, true)).toMatchObject({
      accept: false,
      decline: true,
    });
    expect(Object.values(allowedSteps(order(), NOW, false)).some(Boolean)).toBe(false);
  });

  it('cancels after accepting, before dispatch', () => {
    expect(allowedSteps(order({ status: 'confirmed' }), NOW, true)).toMatchObject({
      cancel: true,
      invoice: false,
      dispatch: false,
    });
  });

  it('walks a seller’s own delivery: invoice, then dispatch, then deliver', () => {
    const own = { deliveryMode: 'seller' as const };
    expect(allowedSteps(order({ ...own, status: 'confirmed' }), NOW, true)).toMatchObject({
      invoice: true,
      dispatch: false,
    });
    expect(
      allowedSteps(order({ ...own, status: 'confirmed', invoiceNumber: 'SP/1' }), NOW, true),
    ).toMatchObject({ invoice: false, dispatch: true });
    expect(allowedSteps(order({ ...own, status: 'dispatched' }), NOW, true).deliver).toBe(true);
    expect(allowedSteps(order({ status: 'dispatched' }), NOW, true).deliver).toBe(false);
  });

  it('confirms a return’s goods or its replacement only when the seller carries it', () => {
    type Return = NonNullable<SellerOrder['return']>;
    const ret = (status: Return['status']): Return => ({
      id: 'ret_1',
      kind: 'return',
      status,
      reason: 'damaged',
      outcome: 'refund',
      lines: [],
      refundPaise: '0',
      contributionPaise: '0',
      pickup: null,
      receivedAt: null,
      refundRequestedAt: null,
      refundedAt: null,
      replacedAt: null,
      settledAt: null,
      withdrawnAt: null,
      createdAt: NOW.toISOString(),
    });
    const own = { deliveryMode: 'seller' as const, status: 'returning' as const };
    expect(
      allowedSteps(order({ ...own, return: ret('requested') }), NOW, true).returnReceived,
    ).toBe(true);
    expect(
      allowedSteps(order({ ...own, return: ret('replacing') }), NOW, true).returnReplaced,
    ).toBe(true);
    expect(
      allowedSteps(order({ status: 'returning', return: ret('requested') }), NOW, true)
        .returnReceived,
    ).toBe(false);
    // A store pickup's return comes back to the seller's counter (trade-extras.md E4).
    expect(
      allowedSteps(
        order({ deliveryMode: 'pickup', status: 'returning', return: ret('requested') }),
        NOW,
        true,
      ).returnReceived,
    ).toBe(true);
    // A shortfall credit has no goods to come back: core-api refuses the step (NOTHING_TO_COLLECT).
    const credit = (status: Return['status']): Return => ({
      ...ret(status),
      kind: 'shortfall',
      reason: 'not_delivered',
    });
    for (const deliveryMode of ['seller', 'pickup'] as const) {
      for (const status of ['requested', 'picked_up'] as const) {
        expect(
          allowedSteps(
            order({ deliveryMode, status: 'returning', return: credit(status) }),
            NOW,
            true,
          ).returnReceived,
          `${deliveryMode} ${status}`,
        ).toBe(false);
      }
    }
  });

  it('words a shortfall credit without a pickup, and a return as before', () => {
    expect(returnTitle({ kind: 'return' })).toBe('Return');
    expect(returnTitle({ kind: 'shortfall' })).toBe('Shortfall credit');
    expect(returnText({ kind: 'return', status: 'requested' })).toMatch(/pickup is booked/);
    expect(returnText({ kind: 'return', status: 'received' })).toBe('Back with you');
    for (const status of ['requested', 'received'] as const) {
      expect(returnText({ kind: 'shortfall', status })).not.toMatch(/pickup|back with you/i);
    }
    expect(returnText({ kind: 'shortfall', status: 'requested' })).toMatch(/never arrived/);
    // Later states read as a return's do.
    expect(returnText({ kind: 'shortfall', status: 'refunded' })).toBe('Refunded to the buyer');
    expect(RETURN_REASON_TEXT.not_delivered).toBe('Never arrived');
  });

  it('readies a store pickup once accepted, and again only if the buyer’s code was never sent', () => {
    const pickup = { deliveryMode: 'pickup' as const };
    const counter = (state: NonNullable<SellerOrder['counterPickup']>['state']) => ({
      state,
      attemptsLeft: 5,
      issuesLeft: 5,
      pickedUpAt: null,
    });
    expect(
      allowedSteps(
        order({ ...pickup, status: 'confirmed', counterPickup: counter('not_issued') }),
        NOW,
        true,
      ),
    ).toMatchObject({ readyForPickup: true, cancel: true, invoice: false, dispatch: false });
    expect(
      allowedSteps(
        order({ ...pickup, status: 'dispatched', counterPickup: counter('not_issued') }),
        NOW,
        true,
      ).readyForPickup,
    ).toBe(true);
    const ready = allowedSteps(
      order({ ...pickup, status: 'dispatched', counterPickup: counter('active') }),
      NOW,
      true,
    );
    expect(ready).toMatchObject({ readyForPickup: false, deliver: false, cancel: true });
    // A carrier's order on its way is not cancelled; a pickup waiting at the counter is (§7).
    expect(allowedSteps(order({ status: 'dispatched' }), NOW, true).cancel).toBe(false);
    // Members enter the code but do not ready the order (org:orders:manage).
    expect(allowedSteps(order({ ...pickup, status: 'confirmed' }), NOW, false).readyForPickup).toBe(
      false,
    );
    expect(allowedSteps(order({ status: 'confirmed' }), NOW, true).readyForPickup).toBe(false);
  });

  it('names a store pickup’s states and that there is no freight', () => {
    expect(orderStatus({ status: 'dispatched', deliveryMode: 'pickup' })).toEqual({
      label: 'Ready: waiting for the buyer',
      tone: 'safe',
    });
    expect(orderStatus({ status: 'confirmed', deliveryMode: 'pickup' }).label).toBe(
      'Accepted: pack for pickup',
    );
    expect(orderStatus({ status: 'delivered', deliveryMode: 'pickup' })).toBe(
      ORDER_STATUS.delivered,
    );
    expect(orderStatus({ status: 'dispatched', deliveryMode: 'platform' })).toBe(
      ORDER_STATUS.dispatched,
    );
    expect(DELIVERY_TEXT.pickup).toBe('the buyer collects from your store, no freight');
  });

  it('walks a project order: confirm or decline, invoice, dispatch, deliver', () => {
    expect(projectSteps({ status: 'paid', invoiceNumber: null }, true)).toMatchObject({
      accept: true,
      decline: true,
    });
    expect(projectSteps({ status: 'confirmed', invoiceNumber: null }, true).invoice).toBe(true);
    expect(projectSteps({ status: 'confirmed', invoiceNumber: 'SP/1' }, true).dispatch).toBe(true);
    expect(projectSteps({ status: 'dispatched', invoiceNumber: 'SP/1' }, true).deliver).toBe(true);
    expect(
      Object.values(projectSteps({ status: 'paid', invoiceNumber: null }, false)).some(Boolean),
    ).toBe(false);
  });
});

describe('the forms', () => {
  it('takes a reason of 3 to 500 characters', () => {
    expect(reasonFrom('  Out of stock  ')).toEqual({ ok: true, value: 'Out of stock' });
    expect(reasonFrom('no')).toEqual({ ok: false, error: 'reason' });
    expect(reasonFrom('x'.repeat(501)).ok).toBe(false);
  });

  it('takes a delivery date from today to 60 days ahead, in IST', () => {
    expect(promiseBounds(NOW)).toEqual({ min: '2026-10-17', max: '2026-12-16' });
    expect(promisedDateFrom('2026-10-20', NOW)).toEqual({ ok: true, value: '2026-10-20' });
    for (const bad of ['2026-10-16', '2026-12-17', '20-10-2026', null]) {
      expect(promisedDateFrom(bad, NOW)).toEqual({ ok: false, error: 'promised_date' });
    }
  });

  it('needs an e-way bill number or a vehicle above ₹50,000 and reads both', () => {
    expect(dispatchFrom({ ewayBillNumber: '', vehicleNumber: '' }, false)).toEqual({
      ok: true,
      value: {},
    });
    // gst-services.md G2: without its own number, the vehicle lets us generate the bill.
    expect(dispatchFrom({ ewayBillNumber: '', vehicleNumber: '' }, true)).toEqual({
      ok: false,
      error: 'VEHICLE_REQUIRED',
    });
    expect(dispatchFrom({ ewayBillNumber: ' ', vehicleNumber: 'ka 01 ab 1234' }, true)).toEqual({
      ok: true,
      value: { vehicleNumber: 'KA01AB1234' },
    });
    expect(dispatchFrom({ ewayBillNumber: '123', vehicleNumber: 'KA01AB1234' }, true)).toEqual({
      ok: false,
      error: 'eway_bill',
    });
    expect(
      dispatchFrom({ ewayBillNumber: '1234 5678 9012', vehicleNumber: 'ka-01-ab-1234' }, true),
    ).toEqual({
      ok: true,
      value: { ewayBillNumber: '123456789012', vehicleNumber: 'KA01AB1234' },
    });
    expect(dispatchFrom({ ewayBillNumber: '123', vehicleNumber: '' }, false).ok).toBe(false);
    expect(dispatchFrom({ ewayBillNumber: '', vehicleNumber: 'TRUCK' }, false)).toEqual({
      ok: false,
      error: 'vehicle',
    });
  });

  it('says the e-way bill: needed, the seller’s own, or generated with its validity', () => {
    const facts = {
      ewayBillNumber: null,
      ewayBillRequired: false,
      ewayBillGenerated: false,
      ewayBillValidUntil: null,
    };
    expect(ewayBillText(facts)).toBeNull();
    expect(ewayBillText({ ...facts, ewayBillRequired: true })).toMatch(
      /your vehicle number and we generate it/,
    );
    expect(ewayBillText({ ...facts, ewayBillRequired: true }, 'platform')).toMatch(
      /carrier makes it/,
    );
    // trade-extras.md E4: a store pickup's bill comes when it is marked ready.
    expect(ewayBillText({ ...facts, ewayBillRequired: true }, 'pickup')).toMatch(
      /the buyer’s vehicle number and we generate it/,
    );
    expect(ewayBillText({ ...facts, ewayBillNumber: '123456789012' })).toBe('123456789012');
    const until = '2026-10-18T06:00:00.000Z';
    expect(
      ewayBillText({
        ...facts,
        ewayBillNumber: '123456789012',
        ewayBillGenerated: true,
        ewayBillValidUntil: until,
      }),
    ).toBe(`123456789012, generated by us, valid until ${moment(until)}`);
  });

  it('takes 1 to 10 uploaded photos, each once, and who received the goods', () => {
    expect(deliveryFrom([MEDIA('1'), MEDIA('1'), 'nope'], ' Asha Rao ')).toEqual({
      ok: true,
      value: { proofPhotoIds: [MEDIA('1')], receivedBy: 'Asha Rao' },
    });
    expect(deliveryFrom([], 'Asha')).toEqual({ ok: false, error: 'proof_photos' });
    expect(
      deliveryFrom(
        'ABCDEFGHJKM'.split('').map((c) => MEDIA(c)),
        'Asha',
      ),
    ).toEqual({ ok: false, error: 'proof_photos' });
    expect(deliveryFrom([MEDIA('1')], 'A')).toEqual({ ok: false, error: 'received_by' });
  });

  it('takes a pickup contact whole or not at all', () => {
    expect(pickupContactFrom(' Dispatch desk ', '+91 98765-43210')).toEqual({
      ok: true,
      contact: { name: 'Dispatch desk', phone: '9876543210' },
    });
    expect(pickupContactFrom('', '')).toEqual({ ok: true, contact: null });
    expect(pickupContactFrom('Desk', '')).toEqual({ ok: false, error: 'pickup_contact' });
    expect(pickupContactFrom('', '9876543210')).toEqual({ ok: false, error: 'pickup_contact' });
    expect(pickupContactFrom('D', '9876543210').ok).toBe(false);
  });
});

describe('the packing slip and the payout', () => {
  it('names the city and PIN code for our carrier, the site and contact when the seller delivers', () => {
    expect(shipTo(order())).toEqual({ lines: ['Bengaluru 560038'], contact: null });
    expect(
      shipTo(
        order({
          deliveryMode: 'seller',
          site: {
            line1: '12, 4th Cross',
            line2: 'Indiranagar',
            city: 'Bengaluru',
            pincode: '560038',
            contactName: 'Meera Iyer',
            contactPhone: '9123456780',
            floor: '2nd floor',
          },
        }),
      ),
    ).toEqual({
      lines: ['12, 4th Cross', 'Indiranagar', 'Bengaluru 560038'],
      contact: 'Meera Iyer, 9123456780, 2nd floor',
    });
  });

  it('names no address when the buyer collects at the counter (E4)', () => {
    expect(shipTo(order({ deliveryMode: 'pickup' }))).toEqual({
      lines: ['Collected at your counter by the buyer, against their pickup code'],
      contact: null,
    });
  });

  const release = {
    payeeRef: `org_${ULID('A')}`,
    payeeKind: 'seller' as const,
    gstClassification: 'registered' as const,
    supplyPaise: '377600',
    supplyTaxablePaise: '320000',
    commissionPaise: '16000',
    commissionGstPaise: '2880',
    tdsPaise: '3200',
    tcsCgstPaise: '1600',
    tcsSgstPaise: '1600',
    tcsIgstPaise: '0',
    platformFeePaise: '20000',
    platformFeeGstPaise: '3600',
    platformFeeDescription: 'Freight',
    netPaise: '352320',
  };

  it('lists the release from the goods to the bank, with a return taken back', () => {
    expect(releaseLines(release, '472000', '194-O')).toEqual([
      { label: 'Goods with GST', amountPaise: 472000n, kind: 'gross' },
      {
        label: 'Refunded to the buyer (returned or claimed)',
        amountPaise: -94400n,
        kind: 'deduction',
      },
      { label: 'Commission', amountPaise: -16000n, kind: 'deduction' },
      { label: 'GST on the commission', amountPaise: -2880n, kind: 'deduction' },
      { label: 'TCS collected, CGST (s.52)', amountPaise: -1600n, kind: 'deduction' },
      { label: 'TCS collected, SGST (s.52)', amountPaise: -1600n, kind: 'deduction' },
      { label: 'TDS deducted (194-O)', amountPaise: -3200n, kind: 'deduction' },
      { label: 'To your bank', amountPaise: 352320n, kind: 'net' },
    ]);
    expect(
      releaseLines({ ...release, supplyPaise: '472000' }, '472000').map((l) => l.label),
    ).not.toContain('Refunded to the buyer (returned or claimed)');
  });

  it('notes the delivery charge the platform keeps and a TDS exemption', () => {
    expect(releaseNotes(release)).toEqual([
      'The buyer also paid ₹236 for delivery, released to us as our own charge, never taken from your money.',
    ]);
    const exempt = {
      ...release,
      tdsPaise: '0',
      tdsExemptReason: 'below_5_lakh_individual' as const,
      platformFeePaise: '0',
      platformFeeGstPaise: '0',
    };
    expect(releaseNotes(exempt, '194-O')).toEqual([
      'No TDS: your sales through us this year are within the exemption (194-O).',
    ]);
    expect(releaseNotes(exempt)).toEqual([
      'No TDS: your sales through us this year are within the exemption.',
    ]);
  });

  it('names the TDS section in force, so switching the setting switches the text (TC-02)', () => {
    const tds = (section: string | null) =>
      releaseLines(release, '472000', section).find((l) => l.amountPaise === -3200n)?.label;
    expect(tds('s.393(1) Table Sl. 8(v) (ex 194-O)')).toBe(
      'TDS deducted (s.393(1) Table Sl. 8(v) (ex 194-O))',
    );
    expect(tds('194-O')).toBe('TDS deducted (194-O)');
    expect(tds(null)).toBe('TDS deducted');
  });

  it('says each payout state in words', () => {
    expect(payoutText('settled')).toBe('In your bank');
    expect(payoutText('mystery')).toBe('mystery');
  });
});
