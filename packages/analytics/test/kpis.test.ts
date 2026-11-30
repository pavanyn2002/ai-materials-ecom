// R1-46's KPIs (docs/design/kpis.md) from analytics events: each traced to the events it counts,
// redeliveries counted once, and GMV equal to the captures the ledger posts for the day.
import { parseEvent, type KnownEvent } from '@platform/contracts';
import { describe, expect, it } from 'vitest';
import { fromDomainEvent, kpisOf, track, type AnalyticsEvent } from '../src/index';

let n = 0;
const at = (minute: number) => new Date(Date.UTC(2026, 9, 14, 4, minute)).toISOString();
/** A domain event as the relay delivers it, turned into its analytics event. */
function ev(
  type: string,
  data: object,
  minute: number,
  id = `evt_${(n += 1)}`,
  occurredAt = at(minute),
): AnalyticsEvent {
  const parsed = parseEvent({ id, type, occurredAt, producer: 'test', data });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  return fromDomainEvent(parsed.event as KnownEvent)!;
}
const capture = (customer: string, paise: string, minute: number, id?: string) =>
  ev(
    'payments.payment.captured.v1',
    {
      intentId: 'pi_1',
      holdId: 'hold_1',
      customerRef: customer,
      purpose: 'order',
      purposeRef: 'o',
      amountPaise: paise,
    },
    minute,
    id,
  );
const order = (orderId: string, projectId: string, minute: number) =>
  ev(
    'commerce.materials_order.paid.v2',
    { orderId, customerId: 'usr_a', sellerOrgId: 'org_s', projectId },
    minute,
  );
const job = (type: string, minute: number) =>
  ev(
    `projects.quick_job.${type}.v1`,
    {
      jobId: 'qjb_1',
      customerId: 'usr_a',
      vendorOrgId: 'org_v',
      ...(type === 'completed' ? { autoReleaseAt: at(600) } : { startsAt: at(600) }),
    },
    minute,
  );

describe('KPIs', () => {
  it('sums GMV from captures as posted, once per delivery, and counts paying customers', () => {
    const events = [
      capture('usr_a', '1180000', 1, 'evt_cap1'),
      capture('usr_a', '1180000', 1, 'evt_cap1'), // the same event redelivered
      capture('usr_b', '250000', 5),
    ];
    const kpis = kpisOf(events);
    // The ledger posts each capture as one entry of the same paise (payments-ledger.md §5 F1).
    expect(kpis.gmvPaise).toBe(1_180_000 + 250_000);
    expect(kpis.transactingCustomers).toBe(2);
  });

  it('measures the funnel by project, dispatch, attach rate and tickets', () => {
    const signed = (project: string, contract: string, minute: number) =>
      ev(
        'projects.contract.signed.v1',
        { projectId: project, contractId: contract, customerId: 'usr_a', vendorOrgId: 'org_v' },
        minute,
      );
    const events = [
      ev('crm.lead.created.v1', { leadId: 'led_1', source: 'web_form' }, 0),
      ev('crm.lead.created.v1', { leadId: 'led_2', source: 'call' }, 0),
      ev(
        'projects.project.requested.v1',
        { projectId: 'prj_1', serviceCode: 'tiling', path: 'quote' },
        1,
      ),
      // Two complete reports on one project are one inspection.
      ev('projects.inspection.completed.v1', { projectId: 'prj_1', inspectionId: 'pin_1' }, 1),
      ev('projects.inspection.completed.v1', { projectId: 'prj_1', inspectionId: 'pin_2' }, 2),
      // A re-signed contract version is still one contracted project.
      signed('prj_1', 'pct_1', 2),
      signed('prj_1', 'pct_2', 3),
      signed('prj_2', 'pct_3', 3),
      order('mto_1', 'prj_1', 3),
      // An order for a project with no contract in the window does not count.
      order('mto_2', 'prj_9', 3),
      job('assigned', 10),
      job('accepted', 40),
      job('completed', 50),
      ev(
        'support.ticket.opened.v1',
        { ticketId: 'tkt_1', customerId: 'usr_a', kind: 'question' },
        55,
      ),
    ];
    const kpis = kpisOf(events);
    expect(kpis.funnel).toEqual({ leads: 2, requests: 1, inspections: 1, contracts: 2 });
    expect(kpis.dispatchAcceptMinutes).toBe(30);
    // prj_1 of the two contracted projects has a paid materials order.
    expect(kpis.materialsAttachRate).toBe(0.5);
    expect(kpis.ticketsPer100).toBe(100);
    expect(kpis.payoutHours).toBeNull();
    expect(kpis.onTimeMilestoneRate).toBeNull();
  });

  it('counts a milestone on time when its first completion is by its due date in IST', () => {
    // 2026-10-14 04:00 UTC is 09:30 IST on the 14th; 20:00 UTC is 01:30 IST on the 15th.
    const done = (milestone: string, dueOn: string | null, utc: string) =>
      ev(
        `projects.milestone.completed.${dueOn ? 'v2' : 'v1'}`,
        {
          projectId: 'prj_1',
          milestoneId: milestone,
          customerId: 'usr_a',
          vendorOrgId: 'org_v',
          autoReleaseAt: at(600),
          ...(dueOn ? { dueOn } : {}),
        },
        0,
        undefined,
        utc,
      );
    const kpis = kpisOf([
      done('pms_1', '2026-10-14', '2026-10-14T04:00:00.000Z'), // on the day: on time
      done('pms_2', '2026-10-14', '2026-10-14T20:00:00.000Z'), // the 15th in IST: late
      done('pms_3', '2026-10-20', '2026-10-14T04:00:00.000Z'), // early
      done('pms_2', '2026-10-14', '2026-10-13T04:00:00.000Z'), // its first completion: on time
      done('pms_4', null, '2026-10-14T04:00:00.000Z'), // v1: no due date, not counted
    ]);
    // pms_2's first completion (the 13th) decides it; pms_4 has no due date.
    expect(kpis.onTimeMilestoneRate).toBe(1);
    expect(
      kpisOf([
        done('pms_1', '2026-10-14', '2026-10-14T04:00:00.000Z'),
        done('pms_2', '2026-10-14', '2026-10-14T20:00:00.000Z'),
      ]).onTimeMilestoneRate,
    ).toBe(0.5);
  });

  it('measures payout time from a release to its payout settling', () => {
    const released = ev(
      'payments.hold.released.v1',
      {
        holdId: 'hold_9',
        customerRef: 'usr_a',
        purpose: 'order',
        purposeRef: 'o',
        payeeRef: 'org_v',
        releasedPaise: '1000',
        payoutIds: [],
      },
      0,
    );
    const settled = ev(
      'payments.payout.settled.v1',
      { payoutId: 'pay_9', holdId: 'hold_9', payeeRef: 'org_v', amountPaise: '1000' },
      120,
    );
    expect(kpisOf([released, settled]).payoutHours).toBe(2);
  });
});

describe('marketplace KPIs (seller-analytics.md §4)', () => {
  const viewed = (customer: string, minute: number) =>
    track({
      id: `evt_view_${(n += 1)}`,
      event: 'product_viewed',
      actor: { type: 'user', id: customer },
      props: { product_id: 'prd_1', category: 'tiles', has_offer: true },
      at: new Date(at(minute)),
    });
  const checkoutPaid = (customer: string, minute: number) =>
    ev(
      'commerce.checkout.paid.v1',
      { checkoutId: `chk_${minute}`, customerId: customer, orderIds: [], totalPaise: '100' },
      minute,
    );
  const seller = (orderId: string) => ({
    orderId,
    checkoutId: 'chk_1',
    customerId: 'usr_a',
    sellerOrgId: 'org_s',
  });
  const step = (type: string, data: object, utc: string) =>
    ev(`commerce.seller_order.${type}.v1`, data, 0, undefined, utc);
  const deadline = '2026-10-15T05:30:00.000Z';
  const delivered9 = (utc: string) =>
    step(
      'delivered',
      { ...seller('mto_9'), releaseAt: deadline, claimBy: deadline, returnBy: deadline },
      utc,
    );
  const delivered = (orderId: string, utc: string) =>
    step(
      'delivered',
      { ...seller(orderId), releaseAt: deadline, claimBy: deadline, returnBy: deadline },
      utc,
    );

  it('converts the customers who viewed into the share who paid a checkout', () => {
    const kpis = kpisOf([
      viewed('usr_a', 1),
      viewed('usr_a', 2),
      viewed('usr_b', 3),
      viewed('usr_c', 4),
      checkoutPaid('usr_a', 10),
      // Paid without a consented view: not in the base, not converted.
      checkoutPaid('usr_d', 11),
    ]);
    expect(kpis.marketplaceConversion).toBeCloseTo(1 / 3);
    expect(kpisOf([checkoutPaid('usr_a', 1)]).marketplaceConversion).toBeNull();
  });

  it('measures acceptance by its deadline, delivery by the promised IST day, and lapses', () => {
    const paidAt = '2026-10-14T05:30:00.000Z';
    const kpis = kpisOf([
      ...['mto_1', 'mto_2', 'mto_3', 'mto_4'].map((id) =>
        step('paid', { ...seller(id), acceptBy: deadline }, paidAt),
      ),
      // On time, then late by six hours.
      step(
        'accepted',
        { ...seller('mto_1'), promisedDate: '2026-10-17' },
        '2026-10-14T09:00:00.000Z',
      ),
      step(
        'accepted',
        { ...seller('mto_2'), promisedDate: '2026-10-17' },
        '2026-10-15T11:30:00.000Z',
      ),
      // 23:00 IST on the 17th is on time; 00:30 IST on the 18th is late.
      delivered('mto_1', '2026-10-17T17:30:00.000Z'),
      delivered('mto_2', '2026-10-17T19:00:00.000Z'),
      // Never accepted, cancelled by the sweep; another cancelled by its seller after paying.
      step('cancelled', { ...seller('mto_3'), by: 'system' }, '2026-10-15T06:00:00.000Z'),
      step('cancelled', { ...seller('mto_4'), by: 'seller' }, '2026-10-14T07:00:00.000Z'),
    ]);
    // One on time of the three whose acceptance fell due (two accepted, one lapsed).
    expect(kpis.acceptedOnTimeRate).toBeCloseTo(1 / 3);
    expect(kpis.deliveredOnTimeRate).toBe(0.5);
    expect(kpis.unacceptedPer100).toBe(25);
    expect(kpisOf([]).acceptedOnTimeRate).toBeNull();
  });

  it('counts an order in the period of each step, finding its other steps in all the events', () => {
    const paid = step(
      'paid',
      { ...seller('mto_9'), acceptBy: deadline },
      '2026-09-30T05:00:00.000Z',
    );
    const accepted = step(
      'accepted',
      { ...seller('mto_9'), promisedDate: '2026-10-03' },
      '2026-09-30T09:00:00.000Z',
    );
    const delivered = delivered9('2026-10-02T09:00:00.000Z');
    // Returned to the seller in October and cancelled by the system: it was accepted in September.
    const cancelled = step(
      'cancelled',
      { ...seller('mto_9'), by: 'system' },
      '2026-10-05T09:00:00.000Z',
    );
    const history = [paid, accepted, delivered, cancelled];
    const october = kpisOf([delivered, cancelled], history);
    expect(october.deliveredOnTimeRate).toBe(1);
    expect(october.acceptedOnTimeRate).toBeNull();
    expect(october.unacceptedPer100).toBeNull();
    const september = kpisOf([paid, accepted], history);
    expect(september.acceptedOnTimeRate).toBe(1);
    expect(september.unacceptedPer100).toBe(0);
    expect(september.deliveredOnTimeRate).toBeNull();
  });
});

describe('platform score (two-way-feedback.md F5)', () => {
  const rated = (
    side: 'customer' | 'vendor',
    subjectId: string,
    rating: number,
    minute: number,
    id?: string,
  ) =>
    ev(
      'projects.platform_rating.submitted.v1',
      {
        ratingId: `plr_${subjectId}_${side}`,
        subjectKind: 'quick_job',
        subjectId,
        side,
        rating,
        ratedBy: side === 'customer' ? 'usr_a' : 'usr_v',
        orgId: side === 'vendor' ? 'org_v' : null,
      },
      minute,
      id,
    );

  it("averages each side's ratings separately, a redelivery counted once", () => {
    const kpis = kpisOf([
      rated('customer', 'qjb_1', 5, 1, 'evt_r1'),
      rated('customer', 'qjb_1', 5, 1, 'evt_r1'), // redelivered
      rated('customer', 'qjb_2', 2, 2),
      rated('vendor', 'qjb_1', 4, 3),
    ]);
    expect(kpis.platformScoreCustomers).toBe(3.5);
    expect(kpis.platformScoreVendors).toBe(4);
    expect(kpis.platformRatings).toBe(3);
  });

  it('is empty without ratings', () => {
    const kpis = kpisOf([]);
    expect(kpis.platformScoreCustomers).toBeNull();
    expect(kpis.platformScoreVendors).toBeNull();
    expect(kpis.platformRatings).toBe(0);
  });
});

describe('sample → order conversion (samples.md §5)', () => {
  const delivered = (sample: string, minute: number, id?: string) =>
    ev(
      'commerce.sample.delivered.v1',
      {
        orderId: 'mto_s',
        checkoutId: 'chk_s',
        customerId: 'usr_a',
        sellerOrgId: 'org_s',
        sampleRefundId: sample,
        variantId: 'var_1',
        productId: 'prd_1',
        amountPaise: '35400',
        windowEndsAt: '2027-01-12T04:00:00.000Z',
      },
      minute,
      id,
    );
  const converted = (sample: string, minute: number) =>
    ev(
      'commerce.sample.converted.v1',
      {
        sampleRefundId: sample,
        orderId: 'mto_s',
        productOrderId: 'mto_p',
        customerId: 'usr_a',
        productId: 'prd_1',
        amountPaise: '35400',
      },
      minute,
    );

  it('is the share of delivered samples whose product was then ordered, redeliveries once', () => {
    const kpis = kpisOf([
      delivered('smr_1', 1, 'evt_s1'),
      delivered('smr_1', 1, 'evt_s1'), // redelivered
      delivered('smr_2', 2),
      delivered('smr_3', 3),
      converted('smr_1', 10),
    ]);
    expect(kpis.samplesDelivered).toBe(3);
    expect(kpis.sampleConversion).toBeCloseTo(1 / 3);
  });

  it('finds a conversion in a later period through the history', () => {
    const october = [delivered('smr_1', 1), delivered('smr_2', 2)];
    const later = converted('smr_2', 50);
    expect(kpisOf(october, [...october, later]).sampleConversion).toBe(0.5);
    expect(kpisOf(october).sampleConversion).toBe(0);
  });

  it('is empty without samples', () => {
    const kpis = kpisOf([]);
    expect(kpis.samplesDelivered).toBe(0);
    expect(kpis.sampleConversion).toBeNull();
  });
});
