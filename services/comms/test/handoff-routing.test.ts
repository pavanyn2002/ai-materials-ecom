// Handoff routing (docs/design/handoff-notifications.md §5, FG-10): each handoff goes to the party
// it now waits for, with the template, the link to the screen where they act and nothing else.
import type { KnownEvent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { routesFor, variablesFor } from '../src/routing';

const DOMAINS = {
  web: 'https://brand.example',
  pro: 'https://pro.brand.example',
  seller: 'https://seller.brand.example',
  ops: 'https://ops.brand.example',
};
const event = (type: string, data: object) =>
  ({
    id: 'evt_1',
    type,
    occurredAt: '2026-11-27T06:30:00.000Z',
    producer: 'core-api',
    data,
  }) as unknown as KnownEvent;
/** [template, recipient, link] of each route. */
const brief = (type: string, data: object) =>
  routesFor(event(type, data), DOMAINS).map((r) => [
    r.templateKey,
    r.recipients.join(','),
    r.variables['link'] ?? null,
  ]);

const RENTER_LINK = 'https://brand.example/account/rentals/rqb_1';
const OWNER_LINK = 'https://seller.brand.example/rentals/bookings/rqb_1';
const booking = {
  bookingId: 'rqb_1',
  equipmentId: 'rqe_1',
  ownerOrgId: 'org_o',
  renterId: 'usr_r',
  cancelledBy: null,
  claimPaise: null,
  refundedPaise: '0',
  retainedPaise: '0',
};
const rental = (from: string | null, to: string, extra: object = {}) =>
  brief('rentals.booking.moved.v1', { ...booking, from, to, ...extra });

describe('rentals (H1)', () => {
  it('tells the owner of a request and a dispute, the renter of every decision', () => {
    expect(rental(null, 'requested')).toEqual([['rental.booking_requested', 'org_o', OWNER_LINK]]);
    expect(rental('requested', 'awaiting_deposit')).toEqual([
      ['rental.deposit_due', 'usr_r', RENTER_LINK],
    ]);
    expect(rental('awaiting_deposit', 'confirmed')).toEqual([
      ['rental.booking_confirmed', 'usr_r', RENTER_LINK],
    ]);
    expect(rental('requested', 'declined')).toEqual([
      ['rental.booking_declined', 'usr_r', RENTER_LINK],
    ]);
    expect(rental('awaiting_deposit', 'expired')).toEqual([
      ['rental.booking_expired', 'usr_r', RENTER_LINK],
    ]);
    expect(rental('returned', 'disputed')).toEqual([
      ['rental.claim_disputed', 'org_o', OWNER_LINK],
    ]);
  });

  it('opens a hire in Pro for a vendor’s team, where the edition has hiring from Pro', () => {
    const [due] = routesFor(
      event('rentals.booking.moved.v1', { ...booking, from: 'requested', to: 'awaiting_deposit' }),
      DOMAINS,
    );
    const PRO_LINK = 'https://pro.brand.example/machines/rqb_1';
    expect(variablesFor(due!, ['vendor'], 'combined')['link']).toBe(PRO_LINK);
    expect(variablesFor(due!, ['household', 'vendor'], 'combined')['link']).toBe(PRO_LINK);
    // Anyone else, and everyone where Pro has no hiring, opens the customer site.
    expect(variablesFor(due!, [])['link']).toBe(RENTER_LINK);
    expect(variablesFor(due!, ['seller'])['link']).toBe(RENTER_LINK);
    expect(variablesFor(due!, null)['link']).toBe(RENTER_LINK);
    expect(variablesFor(due!, ['vendor'], 'materials')['link']).toBe(RENTER_LINK);
    // The owner's link is Seller Hub's, whoever reads it.
    const [asked] = routesFor(
      event('rentals.booking.moved.v1', { ...booking, from: null, to: 'requested' }),
      DOMAINS,
    );
    expect(variablesFor(asked!, ['vendor'])['link']).toBe(OWNER_LINK);
  });

  it('opens a checkout in Pro for a vendor’s team, on the customer site for anyone else', () => {
    const [lapsed] = routesFor(
      event('commerce.seller_order.dispatched.v1', {
        orderId: 'mor_1',
        checkoutId: 'chk_1',
        customerId: 'usr_c',
        sellerOrgId: 'org_s',
      }),
      DOMAINS,
    );
    expect(lapsed).toBeDefined();
    expect(variablesFor(lapsed!, ['vendor'], 'combined')['link']).toBe(
      'https://pro.brand.example/purchases/chk_1',
    );
    expect(variablesFor(lapsed!, [])['link']).toBe('https://brand.example/account/orders/chk_1');
    expect(variablesFor(lapsed!, ['vendor'], 'projects')['link']).toBe(
      'https://brand.example/account/orders/chk_1',
    );
  });

  it('tells the other side of a cancellation', () => {
    expect(rental('confirmed', 'cancelled', { cancelledBy: 'renter' })).toEqual([
      ['rental.booking_cancelled_owner', 'org_o', OWNER_LINK],
    ]);
    expect(rental('confirmed', 'cancelled', { cancelledBy: 'owner' })).toEqual([
      ['rental.booking_cancelled', 'usr_r', RENTER_LINK],
    ]);
  });

  it('asks the renter about a claim with its amount; a return without one waits for settling', () => {
    const [route] = routesFor(
      event('rentals.booking.moved.v1', {
        ...booking,
        from: 'on_hire',
        to: 'returned',
        claimPaise: '150000',
      }),
      DOMAINS,
    );
    expect(route).toMatchObject({
      templateKey: 'rental.claim_raised',
      recipients: ['usr_r'],
      variables: { amount: { amountPaise: '150000', currency: 'INR' }, link: RENTER_LINK },
    });
    expect(rental('on_hire', 'returned')).toEqual([]);
    expect(rental('confirmed', 'on_hire')).toEqual([]);
  });

  it('settles to the renter, and to the owner too after a dispute', () => {
    const settled = (from: string) =>
      routesFor(
        event('rentals.booking.moved.v1', {
          ...booking,
          from,
          to: 'settled',
          refundedPaise: '350000',
          retainedPaise: '150000',
        }),
        DOMAINS,
      ).map((r) => [r.templateKey, r.variables['amount']]);
    expect(settled('returned')).toEqual([
      ['rental.deposit_settled', { amountPaise: '350000', currency: 'INR' }],
    ]);
    expect(settled('disputed')).toEqual([
      ['rental.deposit_settled', { amountPaise: '350000', currency: 'INR' }],
      ['rental.dispute_decided', { amountPaise: '150000', currency: 'INR' }],
    ]);
  });
});

describe('design (H3)', () => {
  const parties = { engagementId: 'dgn_1', customerId: 'usr_c', designerOrgId: 'org_d' };
  const CUSTOMER = 'https://brand.example/account/design/dgn_1';
  const DESIGNER = 'https://pro.brand.example/design/dgn_1';
  const moved = (from: string | null, to: string, by: string) =>
    brief('design.engagement.moved.v1', { ...parties, from, to, by });
  const version = (to: string) =>
    brief('design.version.moved.v1', { ...parties, versionId: 'dvn_1', to });

  it('tells the side the engagement waits for', () => {
    expect(moved(null, 'requested', 'customer')).toEqual([
      ['design.engagement_requested', 'org_d', DESIGNER],
    ]);
    expect(moved('requested', 'proposed', 'designer')).toEqual([
      ['design.proposal_received', 'usr_c', CUSTOMER],
    ]);
    expect(moved('proposed', 'proposed', 'designer')).toEqual([
      ['design.proposal_received', 'usr_c', CUSTOMER],
    ]);
    expect(moved('proposed', 'active', 'customer')).toEqual([
      ['design.proposal_accepted', 'org_d', DESIGNER],
    ]);
    expect(moved('requested', 'declined', 'designer')).toEqual([
      ['design.engagement_declined', 'usr_c', CUSTOMER],
    ]);
    expect(moved('active', 'cancelled', 'customer')).toEqual([
      ['design.engagement_cancelled', 'org_d', DESIGNER],
    ]);
    expect(moved('active', 'cancelled', 'designer')).toEqual([
      ['design.engagement_stopped', 'usr_c', CUSTOMER],
    ]);
    expect(moved('active', 'completed', 'customer')).toEqual([
      ['design.engagement_completed', 'org_d', DESIGNER],
    ]);
  });

  it('sends files to the customer and the decision back to the designer', () => {
    expect(version('submitted')).toEqual([['design.version_submitted', 'usr_c', CUSTOMER]]);
    expect(version('approved')).toEqual([['design.version_approved', 'org_d', DESIGNER]]);
    expect(version('changes_requested')).toEqual([
      ['design.version_changes_requested', 'org_d', DESIGNER],
    ]);
  });
});

describe('approvals a business waits on (H2, H4)', () => {
  it('tells the business a wage run waits, with its period, size and net', () => {
    expect(
      routesFor(
        event('labour.wage_run.created.v1', {
          runId: 'lwr_1',
          orgId: 'org_b',
          from: '2026-11-01',
          to: '2026-11-15',
          lines: 12,
          netPaise: '4800000',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'labour.wage_run_waiting',
        recipients: ['org_b'],
        variables: {
          from: '2026-11-01',
          to: '2026-11-15',
          lines: 12,
          amount: { amountPaise: '4800000', currency: 'INR' },
          link: 'https://pro.brand.example/labour/wages/lwr_1',
        },
      },
    ]);
  });

  it('tells the business a purchase waits, and the member who asked how it was decided', () => {
    const ids = { approvalId: 'pap_1', buyerOrgId: 'org_b', requestedBy: 'usr_m' };
    const link = 'https://brand.example/account/purchases/approvals/pap_1?for=org_b';
    expect(
      routesFor(
        event('commerce.purchase_approval.requested.v1', {
          ...ids,
          amountPaise: '25000000',
          expiresAt: '2026-11-30T06:30:00.000Z',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'purchase.approval_requested',
        recipients: ['org_b'],
        variables: {
          amount: { amountPaise: '25000000', currency: 'INR' },
          expiresAt: '2026-11-30T06:30:00.000Z',
          link,
        },
      },
    ]);
    const decided = (outcome: string) =>
      brief('commerce.purchase_approval.decided.v1', { ...ids, outcome });
    expect(decided('approved')).toEqual([['purchase.approval_approved', 'usr_m', link]]);
    expect(decided('rejected')).toEqual([['purchase.approval_rejected', 'usr_m', link]]);
  });
});

describe('sellers (H5, H6)', () => {
  const order = {
    orderId: 'mto_1',
    checkoutId: 'chk_1',
    customerId: 'usr_c',
    sellerOrgId: 'org_s',
  };
  const link = 'https://seller.brand.example/seller-orders/mto_1';

  it('tells the supplier when its payout starts and stops waiting for a finding', () => {
    expect(brief('commerce.invoice_match.hold_changed.v1', { ...order, held: true })).toEqual([
      ['marketplace.payout_held_finding', 'org_s', link],
    ]);
    expect(brief('commerce.invoice_match.hold_changed.v1', { ...order, held: false })).toEqual([
      ['marketplace.payout_hold_cleared', 'org_s', link],
    ]);
  });

  it('tells the supplier of a pickup booked and a handover disputed, never who collects', () => {
    const [booked] = routesFor(
      event('commerce.seller_order.pickup_booked.v1', {
        ...order,
        slotDate: '2026-11-28',
        slotFrom: '10:00',
        slotTo: '12:00',
        changed: true,
      }),
      DOMAINS,
    );
    expect(booked).toEqual({
      templateKey: 'marketplace.pickup_booked',
      recipients: ['org_s'],
      variables: {
        slotDate: '2026-11-28',
        slotFrom: '10:00',
        slotTo: '12:00',
        changed: true,
        link,
      },
    });
    expect(
      brief('commerce.seller_order.handover_disputed.v1', { ...order, handoverId: 'hov_1' }),
    ).toEqual([['marketplace.handover_disputed', 'org_s', link]]);
  });
});

describe('snags (H7)', () => {
  const snag = {
    projectId: 'prj_1',
    snagId: 'psn_1',
    milestoneId: 'pms_1',
    customerId: 'usr_c',
    vendorOrgId: 'org_v',
  };
  const VENDOR = 'https://pro.brand.example/projects/prj_1/snags';
  const moved = (from: string | null, to: string, by = 'customer') =>
    brief('projects.snag.moved.v1', { ...snag, from, to, by });

  it('asks the vendor to fix, the customer to verify, and closes the loop with the vendor', () => {
    expect(moved(null, 'open', 'staff')).toEqual([['project.snag_raised', 'org_v', VENDOR]]);
    expect(moved('open', 'fixed', 'vendor')).toEqual([
      ['project.snag_fixed', 'usr_c', 'https://brand.example/account/projects/prj_1'],
    ]);
    expect(moved('fixed', 'open')).toEqual([['project.snag_reopened', 'org_v', VENDOR]]);
    expect(moved('fixed', 'closed')).toEqual([['project.snag_closed', 'org_v', VENDOR]]);
    expect(moved('open', 'accepted')).toEqual([['project.snag_closed', 'org_v', VENDOR]]);
    expect(moved('open', 'withdrawn')).toEqual([]);
  });
});

describe('a payment going back (H8)', () => {
  it('tells the customer, saying when it was short', () => {
    const returned = (reason: string) =>
      routesFor(
        event('payments.payment.returned.v1', {
          refundId: 'rf_1',
          holdId: 'hold_1',
          customerRef: 'usr_c',
          purpose: 'order',
          purposeRef: 'mto_1',
          amountPaise: '100000',
          reason,
        }),
        DOMAINS,
      );
    expect(returned('bank_transfer_short')).toEqual([
      {
        templateKey: 'payment.returned',
        recipients: ['usr_c'],
        variables: {
          amount: { amountPaise: '100000', currency: 'INR' },
          purposeLabel: 'order mto_1',
          short: true,
        },
      },
    ]);
    expect(returned('late_payment')[0]?.variables['short']).toBe(false);
  });
});
