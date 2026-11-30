// R2-69's KPIs (docs/design/kpis.md §1.1) from domain events as the relay delivers them: each
// KPI's definition and edge cases, then the plan's verify, a test week whose every R2 KPI is
// worked out by hand from the events seeded for it.
import { parseEvent, type KnownEvent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { fromDomainEvent, kpisOf, weekStart, type AnalyticsEvent } from '../src/index';

let n = 0;
const IST_OFFSET_MS = 330 * 60_000;
/** An IST wall-clock moment as UTC: `ist('2026-10-12', 9)` is 09:00 IST, 03:30 UTC. */
const ist = (day: string, hour = 12, minute = 0) => {
  const wallClock = Date.parse(`${day}T00:00:00.000Z`) + (hour * 60 + minute) * 60_000;
  return new Date(wallClock - IST_OFFSET_MS).toISOString();
};

/** A domain event, delivered at `occurredAt`, turned into its analytics event. */
function ev(type: string, data: object, occurredAt: string, id = `evt_${(n += 1)}`) {
  const parsed = parseEvent({ id, type, occurredAt, producer: 'test', data });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  return fromDomainEvent(parsed.event as KnownEvent)!;
}

const checkout = (
  checkoutId: string,
  customer: string,
  totalPaise: number,
  discountPaise: number | null,
  at: string,
  id?: string,
) =>
  ev(
    `commerce.checkout.paid.${discountPaise === null ? 'v1' : 'v2'}`,
    {
      checkoutId,
      customerId: customer,
      orderIds: ['mto_1'],
      totalPaise: String(totalPaise),
      ...(discountPaise === null
        ? {}
        : { payPaise: String(totalPaise - discountPaise), discountPaise: String(discountPaise) }),
    },
    at,
    id,
  );

const refunded = (contributionPaise: number | null, at: string) =>
  ev(
    'payments.hold.refunded.v1',
    {
      holdId: 'hold_1',
      refundId: `rf_${(n += 1)}`,
      customerRef: 'usr_b',
      purpose: 'order',
      purposeRef: 'mto_3',
      amountPaise: '9000',
      holdStatus: 'held',
      ...(contributionPaise === null ? {} : { contributionPaise: String(contributionPaise) }),
    },
    at,
  );

const quote = (vendorOrgId: string, at: string) =>
  ev(
    'projects.quote.sent.v1',
    { projectId: 'prj_1', quoteId: 'pqt_1', customerId: 'usr_a', vendorOrgId, version: 1 },
    at,
  );

const job = (move: 'accepted' | 'completed', vendorOrgId: string, at: string) =>
  ev(
    `projects.quick_job.${move}.v1`,
    {
      jobId: `qjb_${(n += 1)}`,
      customerId: 'usr_a',
      vendorOrgId,
      ...(move === 'completed' ? { autoReleaseAt: at } : { startsAt: at }),
    },
    at,
  );

const milestone = (vendorOrgId: string, at: string) =>
  ev(
    'projects.milestone.completed.v2',
    {
      projectId: 'prj_1',
      milestoneId: `pms_${(n += 1)}`,
      customerId: 'usr_a',
      vendorOrgId,
      autoReleaseAt: at,
      dueOn: '2026-10-30',
    },
    at,
  );

const rated = (side: 'customer' | 'vendor', orgId: string | null, at: string) =>
  ev(
    'projects.platform_rating.submitted.v1',
    {
      ratingId: `plr_${(n += 1)}`,
      subjectKind: 'quick_job',
      subjectId: `qjb_${n}`,
      side,
      rating: 4,
      ratedBy: 'usr_v',
      orgId,
    },
    at,
  );

const ticket = (at: string, id?: string) =>
  ev(
    'support.ticket.opened.v1',
    { ticketId: `tkt_${(n += 1)}`, customerId: 'usr_a', kind: 'question' },
    at,
    id,
  );

const sellerOrder = (move: 'paid' | 'delivered', sellerOrgId: string, at: string) =>
  ev(
    `commerce.seller_order.${move}.v1`,
    {
      orderId: `mto_${(n += 1)}`,
      checkoutId: 'chk_1',
      customerId: 'usr_a',
      sellerOrgId,
      ...(move === 'paid' ? { acceptBy: at } : { releaseAt: at, claimBy: at, returnBy: at }),
    },
    at,
  );

const materialsDelivered = (at: string) =>
  ev(
    'commerce.materials_order.delivered.v1',
    {
      orderId: `mto_${(n += 1)}`,
      customerId: 'usr_a',
      sellerOrgId: 'org_s1',
      releaseAt: at,
      claimBy: at,
    },
    at,
  );

const activated = (
  subscriptionId: string,
  startsOn: string,
  endsOn: string,
  renewedFrom: string | null,
  at: string,
  id?: string,
) =>
  ev(
    'aftersales.amc.activated.v1',
    {
      subscriptionId,
      customerId: 'usr_a',
      planId: 'amp_1',
      visits: 4,
      paidPaise: '353999',
      startsOn,
      endsOn,
      renewedFrom,
    },
    at,
    id,
  );

const cancelled = (subscriptionId: string, at: string) =>
  ev(
    'aftersales.amc.cancelled.v1',
    {
      subscriptionId,
      customerId: 'usr_a',
      planName: 'Tile care',
      by: 'customer',
      visitsRefunded: 2,
      refundPaise: '176998',
    },
    at,
  );

/** A counter bill billed at `billedAt` and synced at `syncedAt` (later, after no signal). */
const bill = (sellerOrgId: string, billedAt: string, syncedAt = billedAt) =>
  ev(
    'pos.bill.recorded.v1',
    {
      billId: `pbl_${(n += 1)}`,
      sellerOrgId,
      locationId: 'slo_1',
      deviceId: 'pdv_1',
      billedAt,
      totalPaise: '118000',
      lines: 2,
    },
    syncedAt,
  );

const sample = (move: 'delivered' | 'converted', sampleRefundId: string, at: string) =>
  ev(
    `commerce.sample.${move}.v1`,
    move === 'delivered'
      ? {
          orderId: 'mto_s',
          checkoutId: 'chk_s',
          customerId: 'usr_a',
          sellerOrgId: 'org_s1',
          sampleRefundId,
          variantId: 'var_1',
          productId: 'prd_1',
          amountPaise: '35400',
          windowEndsAt: '2027-01-12T04:00:00.000Z',
        }
      : {
          sampleRefundId,
          orderId: 'mto_s',
          productOrderId: 'mto_p',
          customerId: 'usr_a',
          productId: 'prd_1',
          amountPaise: '35400',
        },
    at,
  );

describe('repeat-purchase rate', () => {
  it('is the share of buyers for whom a checkout in the period was not their first', () => {
    const before = [checkout('chk_0', 'usr_a', 1000, 0, ist('2026-10-01'))];
    const period = [
      checkout('chk_1', 'usr_a', 1000, 0, ist('2026-10-13'), 'evt_c1'),
      checkout('chk_1', 'usr_a', 1000, 0, ist('2026-10-13'), 'evt_c1'), // redelivered
      checkout('chk_2', 'usr_b', 1000, 0, ist('2026-10-13')),
      checkout('chk_3', 'usr_b', 1000, 0, ist('2026-10-14')), // two in the period
      checkout('chk_4', 'usr_c', 1000, null, ist('2026-10-14')), // a first, v1 alike
    ];
    expect(kpisOf(period, [...before, ...period]).repeatPurchaseRate).toBeCloseTo(2 / 3);
    // Without the history, usr_a's checkout looks like a first.
    expect(kpisOf(period).repeatPurchaseRate).toBeCloseTo(1 / 3);
  });

  it('does not count a later purchase, and is empty without buyers', () => {
    const period = [checkout('chk_1', 'usr_a', 1000, 0, ist('2026-10-13'))];
    const later = checkout('chk_2', 'usr_a', 1000, 0, ist('2026-10-25'));
    expect(kpisOf(period, [...period, later]).repeatPurchaseRate).toBe(0);
    expect(kpisOf([]).repeatPurchaseRate).toBeNull();
  });
});

describe('active Pro accounts', () => {
  it('counts each vendor organisation with a vendor action once', () => {
    const kpis = kpisOf([
      quote('org_v1', ist('2026-10-12')),
      job('accepted', 'org_v1', ist('2026-10-13')),
      job('completed', 'org_v2', ist('2026-10-13')),
      milestone('org_v3', ist('2026-10-14')),
      rated('vendor', 'org_v4', ist('2026-10-14')),
      // The customer's own rating has no vendor; a ticket is no vendor's action.
      rated('customer', null, ist('2026-10-14')),
      ticket(ist('2026-10-14')),
    ]);
    expect(kpis.activeProAccounts).toBe(4);
    expect(kpisOf([]).activeProAccounts).toBe(0);
  });
});

describe('tickets per 100 orders', () => {
  it('counts marketplace orders delivered beside jobs and materials orders', () => {
    const kpis = kpisOf([
      ticket(ist('2026-10-12')),
      sellerOrder('delivered', 'org_s1', ist('2026-10-12')),
      sellerOrder('delivered', 'org_s2', ist('2026-10-13')),
      sellerOrder('paid', 'org_s2', ist('2026-10-13')), // paid is not served
      materialsDelivered(ist('2026-10-13')),
      job('completed', 'org_v1', ist('2026-10-14')),
    ]);
    expect(kpis.ticketsPer100).toBe(25);
    expect(kpisOf([ticket(ist('2026-10-12'))]).ticketsPer100).toBeNull();
  });
});

describe('promotion cost and uplift', () => {
  it('nets the contributions refunds gave back, and leaves v1 checkouts out', () => {
    const kpis = kpisOf([
      checkout('chk_1', 'usr_a', 100_000, 10_000, ist('2026-10-12')),
      checkout('chk_2', 'usr_b', 300_000, 20_000, ist('2026-10-12')),
      checkout('chk_3', 'usr_c', 200_000, 0, ist('2026-10-13')),
      checkout('chk_4', 'usr_d', 900_000, null, ist('2026-10-13')), // v1: discount unknown
      refunded(4_000, ist('2026-10-14')),
      refunded(null, ist('2026-10-14')), // a refund with no contribution
    ]);
    expect(kpis.promotionCostPaise).toBe(26_000);
    expect(kpis.promotedCheckoutShare).toBeCloseTo(2 / 3);
    // Promoted: (100,000 + 300,000) / 2 against 200,000 unpromoted.
    expect(kpis.promotionUplift).toBe(0);
  });

  it('can be negative in a period of refunds; uplift needs both kinds of checkout', () => {
    const refundsOnly = kpisOf([refunded(5_000, ist('2026-10-14'))]);
    expect(refundsOnly.promotionCostPaise).toBe(-5_000);
    expect(refundsOnly.promotedCheckoutShare).toBeNull();
    const promotedOnly = kpisOf([checkout('chk_1', 'usr_a', 100_000, 10_000, ist('2026-10-12'))]);
    expect(promotedOnly.promotedCheckoutShare).toBe(1);
    expect(promotedOnly.promotionUplift).toBeNull();
  });
});

describe('AMC renewals', () => {
  const week = { from: '2026-10-12', until: '2026-10-19' };

  it('rates the plans ending in the window by their renewals, found at any time', () => {
    const history = [
      activated('amc_1', '2025-10-13', '2026-10-12', null, ist('2025-10-13')),
      activated('amc_3', '2025-10-16', '2026-10-18', null, ist('2025-10-16')),
      activated('amc_5', '2025-10-17', '2026-10-17', null, ist('2025-10-17')),
      cancelled('amc_5', ist('2026-03-01')), // cancelled: not up for renewal
      activated('amc_7', '2025-10-19', '2026-10-19', null, ist('2025-10-19')), // the next week
    ];
    const period = [
      activated('amc_2', '2026-10-13', '2027-10-12', 'amc_1', ist('2026-10-12'), 'evt_a2'),
      activated('amc_2', '2026-10-13', '2027-10-12', 'amc_1', ist('2026-10-12'), 'evt_a2'),
    ];
    const later = [activated('amc_4', '2026-10-19', '2027-10-18', 'amc_3', ist('2026-11-01'))];
    const kpis = kpisOf(period, [...history, ...period, ...later], week);
    expect(kpis.amcRenewals).toBe(1);
    expect(kpis.amcPlansEnded).toBe(2);
    expect(kpis.amcRenewalRate).toBe(1);
    // Before amc_3's late renewal, only amc_1 is renewed.
    expect(kpisOf(period, [...history, ...period], week).amcRenewalRate).toBe(0.5);
  });

  it('reads the window from its events when none is given', () => {
    const kpis = kpisOf([
      activated('amc_1', '2025-10-14', '2026-10-13', null, ist('2026-10-12')),
      activated('amc_2', '2025-10-20', '2026-10-19', null, ist('2026-10-13')),
    ]);
    // The events span 12–13 October: amc_1 ends inside, amc_2 after.
    expect(kpis.amcPlansEnded).toBe(1);
    expect(kpis.amcRenewalRate).toBe(0);
    expect(kpisOf([]).amcRenewalRate).toBeNull();
  });
});

describe('POS adoption', () => {
  it('counts bills on the day they were billed, against the sellers active in the period', () => {
    const synced = ist('2026-10-12', 10);
    const events = [
      bill('org_s1', ist('2026-10-12', 9)),
      bill('org_s1', ist('2026-10-12', 11)),
      bill('org_s3', ist('2026-10-11', 20), synced), // billed the Sunday before, synced Monday
      sellerOrder('paid', 'org_s1', ist('2026-10-12')),
      sellerOrder('paid', 'org_s2', ist('2026-10-12')),
    ];
    // The analytics event's time is the bill's, so a day's events leave that bill out.
    const [from, until] = [ist('2026-10-12', 0), ist('2026-10-13', 0)];
    const monday = events.filter((e) => e.at >= from && e.at < until);
    const kpis = kpisOf(monday);
    expect(kpis.posBills).toBe(2);
    expect(kpis.posSellers).toBe(1);
    expect(kpis.posAdoption).toBe(0.5);
    expect(kpisOf([]).posAdoption).toBeNull();
  });
});

describe('weeks', () => {
  it('start on the IST Monday', () => {
    expect(weekStart('2026-10-12')).toBe('2026-10-12');
    expect(weekStart('2026-10-18')).toBe('2026-10-12');
    expect(weekStart('2026-11-01')).toBe('2026-10-26');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });
});

describe('the test week (the plan’s verify)', () => {
  // Monday 12 to Sunday 18 October 2026, IST; history before it and events after it.
  const WEEK = { from: '2026-10-12', until: '2026-10-19' };
  const before: AnalyticsEvent[] = [
    checkout('chk_0', 'usr_a', 80_000, 5_000, ist('2026-10-05')),
    quote('org_v4', ist('2026-10-10')),
    activated('amc_1', '2025-10-13', '2026-10-12', null, ist('2025-10-13')),
    activated('amc_3', '2025-10-16', '2026-10-15', null, ist('2025-10-16')),
    activated('amc_5', '2025-10-18', '2026-10-17', null, ist('2025-10-18')),
    cancelled('amc_5', ist('2026-03-02')),
    activated('amc_6', '2025-10-15', '2026-10-14', null, ist('2025-10-15')),
    activated('amc_7', '2025-10-21', '2026-10-20', null, ist('2025-10-21')),
  ];
  const week: AnalyticsEvent[] = [
    // Repeat purchase and promotions: four buyers, two repeat (usr_a had chk_0; usr_b buys twice).
    checkout('chk_1', 'usr_a', 100_000, 10_000, ist('2026-10-13'), 'evt_chk1'),
    checkout('chk_1', 'usr_a', 100_000, 10_000, ist('2026-10-13'), 'evt_chk1'), // redelivered
    checkout('chk_2', 'usr_b', 200_000, 0, ist('2026-10-14')),
    checkout('chk_3', 'usr_b', 300_000, 20_000, ist('2026-10-16')),
    checkout('chk_4', 'usr_c', 100_000, 0, ist('2026-10-15')),
    checkout('chk_5', 'usr_d', 50_000, null, ist('2026-10-17')), // v1: not in promotion KPIs
    refunded(4_000, ist('2026-10-17')),
    refunded(null, ist('2026-10-17')),
    // Pro: org_v1 twice, org_v2, org_v3, and org_v5 late on Sunday (IST).
    quote('org_v1', ist('2026-10-12', 10)),
    job('accepted', 'org_v1', ist('2026-10-13')),
    milestone('org_v2', ist('2026-10-14')),
    rated('vendor', 'org_v3', ist('2026-10-15')),
    rated('customer', null, ist('2026-10-15')),
    job('completed', 'org_v5', ist('2026-10-18', 23)),
    // Tickets: three (one redelivered) per six orders served (the job above, four seller orders
    // and a materials order).
    ticket(ist('2026-10-13'), 'evt_t1'),
    ticket(ist('2026-10-13'), 'evt_t1'),
    ticket(ist('2026-10-14')),
    ticket(ist('2026-10-16')),
    sellerOrder('delivered', 'org_s1', ist('2026-10-13')),
    sellerOrder('delivered', 'org_s1', ist('2026-10-14')),
    sellerOrder('delivered', 'org_s2', ist('2026-10-15')),
    sellerOrder('delivered', 'org_s2', ist('2026-10-16')),
    materialsDelivered(ist('2026-10-16')),
    // POS: org_s1 and org_s3 bill; org_s1 and org_s2 sell online.
    sellerOrder('paid', 'org_s1', ist('2026-10-12')),
    sellerOrder('paid', 'org_s2', ist('2026-10-12')),
    bill('org_s1', ist('2026-10-12', 9)),
    bill('org_s1', ist('2026-10-18', 22), ist('2026-10-19', 9)), // synced the next Monday
    bill('org_s3', ist('2026-10-14')),
    // AMC: amc_1 renewed in the week (redelivered once); a first purchase is no renewal.
    activated('amc_2', '2026-10-13', '2027-10-12', 'amc_1', ist('2026-10-12'), 'evt_amc2'),
    activated('amc_2', '2026-10-13', '2027-10-12', 'amc_1', ist('2026-10-12'), 'evt_amc2'),
    activated('amc_8', '2026-10-14', '2027-10-13', null, ist('2026-10-14')),
    // Samples: two delivered.
    sample('delivered', 'smr_1', ist('2026-10-13')),
    sample('delivered', 'smr_2', ist('2026-10-14')),
  ];
  const after: AnalyticsEvent[] = [
    checkout('chk_6', 'usr_d', 70_000, 0, ist('2026-10-20')),
    job('accepted', 'org_v6', ist('2026-10-19', 0, 30)), // Sunday 19:00 UTC, Monday in IST
    activated('amc_4', '2026-10-16', '2027-10-15', 'amc_3', ist('2026-10-26')),
    sample('converted', 'smr_1', ist('2026-10-28')),
  ];
  const all = [...before, ...week, ...after];
  const inWeek = all.filter((e) => e.at >= ist(WEEK.from, 0) && e.at < ist(WEEK.until, 0));

  it('seeds the week it means to', () => {
    // Every event seeded for the week falls in it, and nothing from either side does.
    expect(new Set(inWeek)).toEqual(new Set(week));
  });

  it("matches every R2 KPI's number worked out from the week's events", () => {
    const k = kpisOf(inWeek, all, WEEK);
    expect({
      samplesDelivered: k.samplesDelivered,
      sampleConversion: k.sampleConversion,
      repeatPurchaseRate: k.repeatPurchaseRate,
      activeProAccounts: k.activeProAccounts,
      ticketsPer100: k.ticketsPer100,
      promotionCostPaise: k.promotionCostPaise,
      promotedCheckoutShare: k.promotedCheckoutShare,
      amcRenewals: k.amcRenewals,
      amcPlansEnded: k.amcPlansEnded,
      amcRenewalRate: k.amcRenewalRate,
      posBills: k.posBills,
      posSellers: k.posSellers,
    }).toEqual({
      samplesDelivered: 2,
      sampleConversion: 0.5, // smr_1 converted after the week
      repeatPurchaseRate: 0.5, // usr_a and usr_b of four buyers
      activeProAccounts: 4, // org_v1, org_v2, org_v3, org_v5
      ticketsPer100: 50, // 3 tickets per 6 orders
      promotionCostPaise: 26_000, // 10,000 + 20,000 − 4,000 given back
      promotedCheckoutShare: 0.5, // chk_1 and chk_3 of the four v2 checkouts
      amcRenewals: 1, // amc_2
      amcPlansEnded: 3, // amc_1, amc_3, amc_6 (amc_5 cancelled, amc_7 the week after)
      amcRenewalRate: 2 / 3, // amc_1 in the week, amc_3 after it
      posBills: 3,
      posSellers: 2, // org_s1, org_s3
    });
    // Promoted 200,000 on average against 150,000 unpromoted.
    expect(k.promotionUplift).toBeCloseTo(1 / 3);
    // org_s1 and org_s3 bill of org_s1, org_s2 and org_s3 active.
    expect(k.posAdoption).toBeCloseTo(2 / 3);
  });
});
