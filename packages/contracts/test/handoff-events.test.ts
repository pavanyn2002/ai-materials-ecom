// The handoff events of FG-10 (docs/design/handoff-notifications.md): each is registered, parses
// with its ids, states and paise, and refuses a field that could carry a person's words.
import { describe, expect, it } from 'vitest';
import { appLink, parseEvent } from '../src/index';

const U = '01JABCDEF0123456789ABCDEFG';
const envelope = (type: string, data: Record<string, unknown>) => ({
  id: `evt_${U}`,
  type,
  occurredAt: '2026-11-27T06:30:00.000Z',
  producer: 'core-api',
  data,
});
const seller = {
  orderId: `mto_${U}`,
  checkoutId: `chk_${U}`,
  customerId: `usr_${U}`,
  sellerOrgId: `org_${U}`,
};

const CASES: [string, Record<string, unknown>][] = [
  [
    'rentals.booking.moved.v1',
    {
      bookingId: `rqb_${U}`,
      equipmentId: `rqe_${U}`,
      ownerOrgId: `org_${U}`,
      renterId: `usr_${U}`,
      from: 'on_hire',
      to: 'returned',
      cancelledBy: null,
      claimPaise: '150000',
      refundedPaise: '0',
      retainedPaise: '0',
    },
  ],
  [
    'design.engagement.moved.v1',
    {
      engagementId: `dgn_${U}`,
      customerId: `usr_${U}`,
      designerOrgId: `org_${U}`,
      from: null,
      to: 'requested',
      by: 'customer',
    },
  ],
  [
    'design.version.moved.v1',
    {
      engagementId: `dgn_${U}`,
      customerId: `usr_${U}`,
      designerOrgId: `org_${U}`,
      versionId: `dvn_${U}`,
      to: 'changes_requested',
    },
  ],
  [
    'labour.wage_run.created.v1',
    {
      runId: `lwr_${U}`,
      orgId: `org_${U}`,
      from: '2026-11-01',
      to: '2026-11-15',
      lines: 12,
      netPaise: '4800000',
    },
  ],
  [
    'commerce.purchase_approval.requested.v1',
    {
      approvalId: `pap_${U}`,
      buyerOrgId: `org_${U}`,
      requestedBy: `usr_${U}`,
      amountPaise: '25000000',
      expiresAt: '2026-11-30T06:30:00.000Z',
    },
  ],
  [
    'commerce.purchase_approval.decided.v1',
    {
      approvalId: `pap_${U}`,
      buyerOrgId: `org_${U}`,
      requestedBy: `usr_${U}`,
      outcome: 'rejected',
    },
  ],
  ['commerce.invoice_match.hold_changed.v1', { ...seller, held: true }],
  [
    'commerce.seller_order.pickup_booked.v1',
    { ...seller, slotDate: '2026-11-28', slotFrom: '10:00', slotTo: '12:00', changed: false },
  ],
  ['commerce.seller_order.handover_disputed.v1', { ...seller, handoverId: `hov_${U}` }],
  [
    'projects.snag.moved.v1',
    {
      projectId: `prj_${U}`,
      snagId: `psn_${U}`,
      milestoneId: `pms_${U}`,
      customerId: `usr_${U}`,
      vendorOrgId: `org_${U}`,
      from: 'open',
      to: 'fixed',
      by: 'vendor',
    },
  ],
  [
    'payments.payment.returned.v1',
    {
      refundId: `rf_${U}`,
      holdId: `hold_${U}`,
      customerRef: `usr_${U}`,
      purpose: 'order',
      purposeRef: `mto_${U}`,
      amountPaise: '100000',
      reason: 'bank_transfer_short',
    },
  ],
];

describe('handoff events (handoff-notifications.md §5)', () => {
  it.each(CASES)('%s is registered and parses', (type, data) => {
    expect(parseEvent(envelope(type, data))).toMatchObject({ ok: true });
  });

  it.each(CASES)('%s refuses a note, a reason or a name', (type, data) => {
    for (const extra of ['note', 'reason', 'name']) {
      if (extra in data) continue;
      expect(parseEvent(envelope(type, { ...data, [extra]: 'words' })).ok, extra).toBe(false);
    }
  });

  it('refuses an unknown state and a negative amount', () => {
    const [, rental] = CASES[0]!;
    expect(parseEvent(envelope('rentals.booking.moved.v1', { ...rental, to: 'lost' })).ok).toBe(
      false,
    );
    expect(
      parseEvent(envelope('rentals.booking.moved.v1', { ...rental, claimPaise: '-1' })).ok,
    ).toBe(false);
    const [, returned] = CASES[10]!;
    expect(
      parseEvent(envelope('payments.payment.returned.v1', { ...returned, reason: 'because' })).ok,
    ).toBe(false);
  });
});

describe('handoff links (messaging.md M7)', () => {
  const domains = {
    web: 'https://brand.example',
    pro: 'https://pro.brand.example',
    seller: 'https://seller.brand.example',
    ops: 'https://ops.brand.example',
  };

  it('open each party’s own screen', () => {
    expect(
      appLink(domains, { kind: 'rental_booking', bookingId: 'rqb_1', audience: 'renter' }),
    ).toBe('https://brand.example/account/rentals/rqb_1');
    // A vendor's team hires and buys from Pro.
    expect(
      appLink(domains, { kind: 'rental_booking', bookingId: 'rqb_1', audience: 'vendor_renter' }),
    ).toBe('https://pro.brand.example/machines/rqb_1');
    expect(appLink(domains, { kind: 'vendor_checkout', checkoutId: 'chk_1' })).toBe(
      'https://pro.brand.example/purchases/chk_1',
    );
    expect(
      appLink(domains, { kind: 'rental_booking', bookingId: 'rqb_1', audience: 'owner' }),
    ).toBe('https://seller.brand.example/rentals/bookings/rqb_1');
    expect(
      appLink(domains, { kind: 'design_engagement', engagementId: 'dgn_1', audience: 'designer' }),
    ).toBe('https://pro.brand.example/design/dgn_1');
    expect(
      appLink(domains, { kind: 'design_engagement', engagementId: 'dgn_1', audience: 'customer' }),
    ).toBe('https://brand.example/account/design/dgn_1');
    expect(appLink(domains, { kind: 'wage_run', runId: 'lwr_1' })).toBe(
      'https://pro.brand.example/labour/wages/lwr_1',
    );
    expect(
      appLink(domains, { kind: 'purchase_approval', approvalId: 'pap_1', orgId: 'org_1' }),
    ).toBe('https://brand.example/account/purchases/approvals/pap_1?for=org_1');
    expect(appLink(domains, { kind: 'vendor_snags', projectId: 'prj_1' })).toBe(
      'https://pro.brand.example/projects/prj_1/snags',
    );
  });

  it('open an order in Ops for staff, and an invitation in the app that lists it (FI-13)', () => {
    expect(appLink(domains, { kind: 'staff_materials_order', orderId: 'mto_1' })).toBe(
      'https://ops.brand.example/queues/materials-orders/mto_1',
    );
    expect(appLink(domains, { kind: 'staff_marketplace_order', orderId: 'mto_1' })).toBe(
      'https://ops.brand.example/marketplace/orders/mto_1',
    );
    const invitation = (orgKind: 'household' | 'vendor' | 'seller' | 'trade_buyer' | 'platform') =>
      appLink(domains, { kind: 'invitation', orgKind });
    expect(invitation('vendor')).toBe('https://pro.brand.example/setup');
    expect(invitation('seller')).toBe('https://seller.brand.example/account');
    expect(invitation('trade_buyer')).toBe('https://brand.example/account/trade');
    expect(invitation('household')).toBe('https://brand.example/account/projects');
    expect(invitation('platform')).toBe('https://brand.example/account/projects');
  });
});
