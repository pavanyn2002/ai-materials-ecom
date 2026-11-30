import { parseEvent, type KnownEvent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import {
  assertNoPii,
  DOMAIN_EVENT_NAMES,
  fromDomainEvent,
  isDomainEventName,
  PiiRejected,
  track,
} from '../src/index';

const at = '2026-10-13T06:00:00.000Z';
const domain = (type: string, data: object) => {
  const parsed = parseEvent({ id: 'evt_1', type, occurredAt: at, producer: 'test', data });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  return parsed.event as KnownEvent;
};

describe('PII policy', () => {
  it('refuses sensitive keys and values that look like contacts', () => {
    expect(() => assertNoPii({ phone: 'x' })).toThrow(PiiRejected);
    expect(() => assertNoPii({ Email: 'x' })).toThrow(PiiRejected);
    expect(() => assertNoPii({ note: 'call 9876543210' })).toThrow(/note/);
    expect(() => assertNoPii({ note: '+91 9876543210' })).toThrow(PiiRejected);
    expect(() => assertNoPii({ who: 'asha@example.in' })).toThrow(PiiRejected);
    expect(() =>
      assertNoPii({ amount_paise: 118000, kind: 'vendor', ref: 'usr_01M4T' }),
    ).not.toThrow();
  });

  it('builds a strict envelope', () => {
    const event = track({
      id: 'evt_1',
      event: 'page_viewed',
      actor: { type: 'staff', id: 'usr_1' },
      props: { path: '/audit' },
      at: new Date(at),
    });
    expect(event).toEqual({
      id: 'evt_1',
      event: 'page_viewed',
      actor: { type: 'staff', id: 'usr_1' },
      org: null,
      props: { path: '/audit' },
      at,
      requestId: null,
    });
    expect(() => track({ ...event, event: 'Bad Name', at: new Date(at) })).toThrow();
  });
});

describe('domain events', () => {
  it('counts staff and customer sign-ins separately', () => {
    const staff = fromDomainEvent(
      domain('identity.session.created.v1', { sessionId: 'ses_1', userId: 'usr_1', kind: 'staff' }),
    );
    expect(staff).toMatchObject({
      id: 'evt_1',
      event: 'staff_signed_in',
      actor: { type: 'staff', id: 'usr_1' },
    });
    const user = fromDomainEvent(
      domain('identity.session.created.v1', { sessionId: 'ses_2', userId: 'usr_2', kind: 'user' }),
    );
    expect(user?.event).toBe('user_signed_in');
  });

  it('carries amounts and kinds, never more', () => {
    const captured = fromDomainEvent(
      domain('payments.payment.captured.v1', {
        intentId: 'pi_1',
        holdId: 'hold_1',
        customerRef: 'usr_c',
        purpose: 'milestone',
        purposeRef: 'ms_1',
        amountPaise: '118000',
      }),
    );
    expect(captured).toMatchObject({
      event: 'payment_captured',
      props: { purpose: 'milestone', amount_paise: 118000 },
    });
    expect(captured?.props).not.toHaveProperty('purposeRef');
    const failed = fromDomainEvent(
      domain('payments.payout.failed.v1', {
        payoutId: 'pay_1',
        holdId: 'hold_1',
        payeeRef: 'org_v',
        amountPaise: '5',
        failureCode: 'acct',
      }),
    );
    expect(failed).toMatchObject({ org: 'org_v', props: { failure_code: 'acct' } });
  });

  it("carries a milestone's due date and an order's project, null from v1 (kpis.md)", () => {
    const completed = {
      projectId: 'prj_1',
      milestoneId: 'pms_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
    };
    const props = (type: string, data: object) => fromDomainEvent(domain(type, data))?.props;
    expect(
      props('projects.milestone.completed.v2', {
        ...completed,
        autoReleaseAt: at,
        dueOn: '2026-10-20',
      }),
    ).toEqual({ project_id: 'prj_1', milestone_id: 'pms_1', due_on: '2026-10-20' });
    expect(props('projects.milestone.completed.v1', { ...completed, autoReleaseAt: at })).toEqual({
      project_id: 'prj_1',
      milestone_id: 'pms_1',
      due_on: null,
    });
    const order = { orderId: 'mto_1', customerId: 'usr_c', sellerOrgId: 'org_s' };
    expect(props('commerce.materials_order.paid.v2', { ...order, projectId: 'prj_1' })).toEqual({
      order_id: 'mto_1',
      project_id: 'prj_1',
    });
    expect(props('commerce.materials_order.paid.v1', order)).toEqual({
      order_id: 'mto_1',
      project_id: null,
    });
    // The marketplace's SLA dates and who cancelled (seller-analytics.md §4).
    const seller = { ...order, checkoutId: 'chk_1' };
    expect(
      props('commerce.seller_order.paid.v1', { ...seller, acceptBy: '2026-10-15T05:30:00.000Z' }),
    ).toEqual({ order_id: 'mto_1', accept_by: '2026-10-15T05:30:00.000Z' });
    expect(
      props('commerce.seller_order.accepted.v1', { ...seller, promisedDate: '2026-10-18' }),
    ).toEqual({ order_id: 'mto_1', promised_date: '2026-10-18' });
    expect(props('commerce.seller_order.cancelled.v1', { ...seller, by: 'system' })).toEqual({
      order_id: 'mto_1',
      by: 'system',
    });
    expect(
      props('commerce.checkout.paid.v1', {
        checkoutId: 'chk_1',
        customerId: 'usr_c',
        orderIds: ['mto_1'],
        totalPaise: '472000',
      }),
    ).toEqual({
      checkout_id: 'chk_1',
      total_paise: 472000,
      pay_paise: null,
      discount_paise: null,
    });
    // The platform score (two-way-feedback.md F5): the side and the rating, the vendor's org.
    const rated = fromDomainEvent(
      domain('projects.platform_rating.submitted.v1', {
        ratingId: 'plr_1',
        subjectKind: 'project',
        subjectId: 'prj_1',
        side: 'vendor',
        rating: 2,
        ratedBy: 'usr_v',
        orgId: 'org_v',
      }),
    );
    expect(rated).toMatchObject({ actor: { type: 'user', id: 'usr_v' }, org: 'org_v' });
    expect(rated?.props).toEqual({
      side: 'vendor',
      rating: 2,
      subject_kind: 'project',
      subject_id: 'prj_1',
    });
  });

  it("maps the R2 KPIs' events (kpis.md §1.1, R2-69)", () => {
    const props = (type: string, data: object) => fromDomainEvent(domain(type, data))?.props;
    const checkout = {
      checkoutId: 'chk_1',
      customerId: 'usr_c',
      orderIds: ['mto_1'],
      totalPaise: '472000',
    };
    // v2 names {Brand}'s contribution; a v1 checkout's discount is unknown, not zero.
    const promoted = { ...checkout, payPaise: '422000', discountPaise: '50000' };
    expect(props('commerce.checkout.paid.v2', promoted)).toEqual({
      checkout_id: 'chk_1',
      total_paise: 472000,
      pay_paise: 422000,
      discount_paise: 50000,
    });
    expect(props('commerce.checkout.paid.v1', { ...checkout, payPaise: '472000' })).toEqual({
      checkout_id: 'chk_1',
      total_paise: 472000,
      pay_paise: 472000,
      discount_paise: null,
    });
    // A refund's contribution given back to {Brand} (promotions.md P5); none when absent.
    const refund = {
      holdId: 'hold_1',
      refundId: 'rf_1',
      customerRef: 'usr_c',
      purpose: 'order',
      purposeRef: 'mto_1',
      amountPaise: '9000',
      holdStatus: 'held',
    };
    expect(props('payments.hold.refunded.v1', { ...refund, contributionPaise: '1000' })).toEqual({
      purpose: 'order',
      amount_paise: 9000,
      contribution_paise: 1000,
    });
    expect(props('payments.hold.refunded.v1', refund)?.['contribution_paise']).toBe(0);
    // A quote sent counts for the vendor's organisation (weekly active Pro accounts).
    const quote = fromDomainEvent(
      domain('projects.quote.sent.v1', {
        projectId: 'prj_1',
        quoteId: 'pqt_1',
        customerId: 'usr_c',
        vendorOrgId: 'org_v',
        version: 2,
      }),
    );
    expect(quote).toMatchObject({ event: 'quote_sent', org: 'org_v' });
    expect(quote?.props).toEqual({ project_id: 'prj_1', quote_id: 'pqt_1', version: 2 });
    // TP-19's version, which says whether it revises one the customer had, counts the same.
    const revised = fromDomainEvent(
      domain('projects.quote.sent.v2', {
        projectId: 'prj_1',
        quoteId: 'pqt_1',
        customerId: 'usr_c',
        vendorOrgId: 'org_v',
        version: 2,
        revised: true,
      }),
    );
    expect(revised).toMatchObject({ event: 'quote_sent', org: 'org_v' });
    expect(revised?.props).toEqual({ project_id: 'prj_1', quote_id: 'pqt_1', version: 2 });
    // An AMC plan's activation names the plan it renews; its cancellation who cancelled.
    const activated = fromDomainEvent(
      domain('aftersales.amc.activated.v1', {
        subscriptionId: 'amc_2',
        customerId: 'usr_c',
        planId: 'amp_1',
        visits: 4,
        paidPaise: '353999',
        startsOn: '2027-10-13',
        endsOn: '2028-10-12',
        renewedFrom: 'amc_1',
      }),
    );
    expect(activated).toMatchObject({ event: 'amc_activated', actor: { id: 'usr_c' } });
    expect(activated?.props).toEqual({
      subscription_id: 'amc_2',
      plan_id: 'amp_1',
      renewed_from: 'amc_1',
      starts_on: '2027-10-13',
      ends_on: '2028-10-12',
      visits: 4,
      amount_paise: 353999,
    });
    expect(
      props('aftersales.amc.cancelled.v1', {
        subscriptionId: 'amc_1',
        customerId: 'usr_c',
        planName: 'Tile care',
        by: 'customer',
        visitsRefunded: 2,
        refundPaise: '176998',
      }),
    ).toEqual({ subscription_id: 'amc_1', by: 'customer' });
    // A counter bill: the seller's, at the moment it was billed (not synced); no customer data.
    const bill = fromDomainEvent(
      domain('pos.bill.recorded.v1', {
        billId: 'pbl_1',
        sellerOrgId: 'org_s',
        locationId: 'slo_1',
        deviceId: 'pdv_1',
        billedAt: '2026-10-12T15:00:00.000Z',
        totalPaise: '118000',
        lines: 2,
      }),
    );
    expect(bill).toMatchObject({
      event: 'pos_bill_recorded',
      org: 'org_s',
      at: '2026-10-12T15:00:00.000Z',
    });
    expect(bill?.props).toEqual({
      bill_id: 'pbl_1',
      location_id: 'slo_1',
      device_id: 'pdv_1',
      total_paise: 118000,
      lines: 2,
    });
    for (const name of ['quote_sent', 'amc_activated', 'amc_cancelled', 'pos_bill_recorded']) {
      expect(isDomainEventName(name), name).toBe(true);
    }
  });

  it('maps every routed type and ignores the rest', () => {
    const sellerOrder = {
      orderId: 'mto_1',
      checkoutId: 'chk_1',
      customerId: 'usr_c',
      sellerOrgId: 'org_s',
    };
    const completed = {
      projectId: 'prj_1',
      milestoneId: 'pms_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
    };
    const samples: [string, object, string][] = [
      [
        'identity.user.created.v1',
        { userId: 'usr_1', signupMethod: 'phone_otp' },
        'user_signed_up',
      ],
      [
        'identity.org.created.v1',
        { orgId: 'org_1', kind: 'vendor', createdBy: 'usr_1' },
        'org_created',
      ],
      [
        'identity.membership.changed.v1',
        { membershipId: 'mem_1', orgId: 'org_1', userId: null, change: 'invited', role: 'member' },
        'member_invited',
      ],
      [
        'payments.hold.released.v1',
        {
          holdId: 'hold_1',
          customerRef: 'usr_c',
          purpose: 'order',
          purposeRef: 'o',
          payeeRef: 'org_v',
          releasedPaise: '10',
          payoutIds: [],
        },
        'hold_released',
      ],
      [
        'payments.hold.refunded.v1',
        {
          holdId: 'hold_1',
          refundId: 'rf_1',
          customerRef: 'usr_c',
          purpose: 'order',
          purposeRef: 'o',
          amountPaise: '10',
          holdStatus: 'held',
        },
        'hold_refunded',
      ],
      [
        'payments.payout.settled.v1',
        { payoutId: 'pay_1', holdId: 'hold_1', payeeRef: 'org_v', amountPaise: '10' },
        'payout_settled',
      ],
      [
        'payments.reconciliation.break_found.v1',
        { runId: 'rr_1', breakId: 'rb_1', kind: 'X', amountPaise: '1' },
        'reconciliation_break_found',
      ],
      [
        'comms.delivery.failed.v1',
        {
          notificationId: 'ntf_1',
          deliveryId: 'dlv_1',
          templateKey: 'hold.held',
          channel: 'email',
          attempts: 5,
          lastErrorCode: null,
        },
        'notification_delivery_failed',
      ],
      // R1-46's KPIs (docs/design/kpis.md).
      ['crm.lead.created.v1', { leadId: 'led_1', source: 'web_form' }, 'lead_created'],
      [
        'projects.project.requested.v1',
        { projectId: 'prj_1', serviceCode: 'tiling', path: 'quote' },
        'project_requested',
      ],
      // TP-19's version counts the same, whoever made the request.
      [
        'projects.project.requested.v2',
        {
          projectId: 'prj_1',
          serviceCode: 'tiling',
          path: 'quote',
          customerId: 'usr_c',
          by: 'staff',
        },
        'project_requested',
      ],
      [
        'projects.quick_job.accepted.v1',
        {
          jobId: 'qjb_1',
          customerId: 'usr_c',
          vendorOrgId: 'org_v',
          startsAt: '2026-10-14T05:30:00.000Z',
        },
        'quick_job_accepted',
      ],
      [
        'commerce.materials_order.paid.v1',
        { orderId: 'mto_1', customerId: 'usr_c', sellerOrgId: 'org_s' },
        'materials_order_paid',
      ],
      [
        'commerce.materials_order.paid.v2',
        { orderId: 'mto_1', customerId: 'usr_c', sellerOrgId: 'org_s', projectId: 'prj_1' },
        'materials_order_paid',
      ],
      [
        'projects.inspection.completed.v1',
        { projectId: 'prj_1', inspectionId: 'pin_1' },
        'inspection_completed',
      ],
      [
        'projects.milestone.completed.v1',
        { ...completed, autoReleaseAt: at },
        'milestone_completed',
      ],
      [
        'projects.milestone.completed.v2',
        { ...completed, autoReleaseAt: at, dueOn: '2026-10-20' },
        'milestone_completed',
      ],
      [
        'support.ticket.opened.v1',
        { ticketId: 'tkt_1', customerId: 'usr_c', kind: 'grievance' },
        'support_ticket_opened',
      ],
      [
        'commerce.checkout.paid.v1',
        { checkoutId: 'chk_1', customerId: 'usr_c', orderIds: ['mto_1'], totalPaise: '100' },
        'marketplace_checkout_paid',
      ],
      ['commerce.seller_order.paid.v1', { ...sellerOrder, acceptBy: at }, 'seller_order_paid'],
      [
        'commerce.seller_order.accepted.v1',
        { ...sellerOrder, promisedDate: '2026-10-20' },
        'seller_order_accepted',
      ],
      [
        'commerce.seller_order.delivered.v1',
        { ...sellerOrder, releaseAt: at, claimBy: at, returnBy: at },
        'seller_order_delivered',
      ],
      [
        'commerce.seller_order.cancelled.v1',
        { ...sellerOrder, by: 'seller' },
        'seller_order_cancelled',
      ],
      [
        'projects.platform_rating.submitted.v1',
        {
          ratingId: 'plr_1',
          subjectKind: 'quick_job',
          subjectId: 'qjb_1',
          side: 'customer',
          rating: 4,
          ratedBy: 'usr_c',
          orgId: null,
        },
        'platform_rated',
      ],
      [
        'commerce.sample.delivered.v1',
        {
          ...sellerOrder,
          sampleRefundId: 'smr_1',
          variantId: 'var_1',
          productId: 'prd_1',
          amountPaise: '35400',
          windowEndsAt: '2027-01-14T10:00:00.000Z',
        },
        'sample_delivered',
      ],
      [
        'commerce.sample.converted.v1',
        {
          sampleRefundId: 'smr_1',
          orderId: 'mto_1',
          productOrderId: 'mto_2',
          customerId: 'usr_c',
          productId: 'prd_1',
          amountPaise: '35400',
        },
        'sample_converted',
      ],
    ];
    for (const [type, data, expected] of samples) {
      expect(fromDomainEvent(domain(type, data))?.event).toBe(expected);
      // Every name a domain event produces is reserved: apps cannot send it (SVC-11).
      expect(isDomainEventName(expected), expected).toBe(true);
    }
    expect(
      fromDomainEvent(
        domain('payments.hold.held.v1', { holdId: 'hold_1', purpose: 'order', purposeRef: 'o' }),
      ),
    ).toBeNull();
  });
});

describe('reserved names (SVC-11)', () => {
  it('lists every name a domain event can become, KPIs first, and nothing an app would send', () => {
    for (const name of [
      'payment_captured',
      'contract_signed',
      'lead_created',
      'staff_signed_in',
      'user_signed_in',
      'member_role_changed',
      'member_removed',
      'quick_job_assigned',
      'quick_job_completed',
      'payout_failed',
      'materials_order_delivered',
    ]) {
      expect(isDomainEventName(name), name).toBe(true);
    }
    expect(isDomainEventName('queue_opened')).toBe(false);
    expect(new Set(DOMAIN_EVENT_NAMES).size).toBe(DOMAIN_EVENT_NAMES.length);
  });
});
