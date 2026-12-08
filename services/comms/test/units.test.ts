import { createCipheriv, createSign, generateKeyPairSync } from 'node:crypto';
import type { KnownEvent } from '@platform/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isPushServiceEndpoint, SubscriptionGoneError, webPushChannel } from '../src/push';
import { identityResolver } from '../src/recipients';
import { routesFor } from '../src/routing';
import { createSealer } from '../src/seal';
import {
  canonicalString,
  httpSns,
  isSnsUrl,
  isSubscribeUrlFor,
  parseTopicArn,
  sesStatuses,
  verifySns,
  type SnsMessage,
} from '../src/sns';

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
    occurredAt: '2026-10-13T00:30:00.000Z',
    producer: 'payments',
    data,
  }) as unknown as KnownEvent;

describe('routing', () => {
  it('sends a lead first-response breach to the presales list, linked to the lead', () => {
    expect(
      routesFor(
        event('crm.lead.sla_breached.v1', {
          leadId: 'led_1',
          assignedTo: null,
          dueAt: '2026-10-14T04:45:00.000Z',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'crm.lead.sla_breached',
        recipients: ['list:presales'],
        variables: {
          dueAt: '2026-10-14T04:45:00.000Z',
          link: 'https://ops.brand.example/crm/led_1',
        },
      },
    ]);
  });

  it('sends the pickup code and a reorder’s day to the buyer (trade-extras.md §6)', () => {
    expect(
      routesFor(
        event('commerce.seller_order.ready_for_pickup.v1', {
          orderId: 'mto_1',
          checkoutId: 'chk_1',
          customerId: 'usr_c',
          sellerOrgId: 'org_s',
          locationId: 'slo_1',
          code: '123456',
          issue: 1,
        }),
        DOMAINS,
      ),
    ).toMatchObject([
      {
        templateKey: 'marketplace.ready_for_pickup',
        recipients: ['usr_c'],
        variables: { code: '123456', link: 'https://brand.example/account/orders/chk_1' },
      },
    ]);
    expect(
      routesFor(
        event('commerce.reorder.due.v1', {
          reorderId: 'rod_1',
          customerId: 'usr_c',
          dueOn: '2026-10-21',
          pricedPaise: '118000',
          available: 2,
          unavailable: 1,
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'marketplace.reorder_due',
        recipients: ['usr_c'],
        variables: {
          amount: { amountPaise: '118000', currency: 'INR' },
          link: 'https://brand.example/account/reorders/rod_1',
        },
      },
    ]);
  });

  it('tells both trade accounts their referral earned points, linked to the trade page', () => {
    expect(
      routesFor(
        event('growth.referral.rewarded.v1', {
          referralId: 'rfl_1',
          kind: 'trade',
          referrerRef: 'org_a',
          referredRef: 'org_b',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'growth.referral_rewarded',
        recipients: ['org_a', 'org_b'],
        variables: { reward: 'trade points', link: 'https://brand.example/account/trade' },
      },
    ]);
  });

  it('acknowledges tickets, sends replies and resolutions, and alerts Support (support.md §5)', () => {
    const opened = routesFor(
      event('support.ticket.opened.v1', {
        ticketId: 'tkt_1',
        customerId: 'usr_c',
        kind: 'grievance',
      }),
      DOMAINS,
    );
    expect(opened).toEqual([
      {
        templateKey: 'support.ticket.opened',
        recipients: ['usr_c'],
        variables: {
          reference: 'tkt_1',
          grievance: true,
          link: 'https://brand.example/account/support/tkt_1',
        },
      },
    ]);
    const resolved = routesFor(
      event('support.ticket.resolved.v1', { ticketId: 'tkt_1', customerId: 'usr_c' }),
      DOMAINS,
    );
    expect(resolved[0]).toMatchObject({
      templateKey: 'support.ticket.resolved',
      recipients: ['usr_c'],
    });
    // The windows core-api enforces travel with the events and are stated as they are (S3).
    const stamped = routesFor(
      event('support.ticket.opened.v1', {
        ticketId: 'tkt_1',
        customerId: 'usr_c',
        kind: 'grievance',
        grievanceResolveDays: 21,
      }),
      DOMAINS,
    );
    expect(stamped[0]?.variables['settings']).toEqual({
      support: { deadlines: { grievance: { resolve_days: 21 } } },
    });
    const reopen = routesFor(
      event('support.ticket.resolved.v1', {
        ticketId: 'tkt_1',
        customerId: 'usr_c',
        reopenDays: 10,
      }),
      DOMAINS,
    );
    expect(reopen[0]?.variables['settings']).toEqual({ support: { tickets: { reopen_days: 10 } } });
    const breached = routesFor(
      event('support.ticket.sla_breached.v1', {
        ticketId: 'tkt_1',
        kind: 'question',
        deadline: 'respond',
        dueAt: '2026-10-14T06:00:00.000Z',
        level: 1,
      }),
      DOMAINS,
    );
    expect(breached).toEqual([
      {
        templateKey: 'support.ticket.sla_breached',
        recipients: ['list:support'],
        variables: {
          reference: 'tkt_1',
          deadline: 'respond',
          dueAt: '2026-10-14T06:00:00.000Z',
          link: 'https://ops.brand.example/support/tkt_1',
        },
      },
    ]);
  });

  it('tells a vendor of its verification decisions, linked to Pro (pro-app.md §5)', () => {
    const changed = (kind: string, to: string) =>
      event('network.party.status_changed.v1', { orgId: 'org_v', kind, from: 'in_review', to });
    expect(routesFor(changed('vendor', 'verified'), DOMAINS)).toEqual([
      {
        templateKey: 'network.status_changed',
        recipients: ['org_v'],
        variables: { statusLabel: 'verified', link: 'https://pro.brand.example/verification' },
      },
    ]);
    expect(routesFor(changed('vendor', 'draft'), DOMAINS)[0]?.variables['statusLabel']).toBe(
      'application open for changes',
    );
    // Sellers get their notices with Seller Hub (Wave 2).
    expect(routesFor(changed('seller', 'verified'), DOMAINS)).toEqual([]);
  });

  it('tells vendors of invitations, customers of quotes, and both parties of the contract', () => {
    expect(
      routesFor(
        event('projects.vendor.invited.v1', {
          projectId: 'prj_1',
          vendorOrgId: 'org_v',
          serviceCode: 'tiling',
          city: 'Bengaluru',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.invited',
        recipients: ['org_v'],
        variables: {
          serviceCode: 'tiling',
          city: 'Bengaluru',
          link: 'https://pro.brand.example/projects/prj_1',
        },
      },
    ]);
    expect(
      routesFor(
        event('projects.quote.sent.v1', {
          projectId: 'prj_1',
          quoteId: 'pqt_1',
          customerId: 'usr_c',
          vendorOrgId: 'org_v',
          version: 1,
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.quote_received',
        recipients: ['usr_c'],
        variables: { link: 'https://brand.example/account/projects/prj_1/quotes' },
      },
    ]);
    expect(
      routesFor(
        event('projects.contract.generated.v1', {
          projectId: 'prj_1',
          contractId: 'pct_1',
          customerId: 'usr_c',
          vendorOrgId: 'org_v',
        }),
        DOMAINS,
      ).map((r) => [r.recipients[0], r.variables['link']]),
    ).toEqual([
      ['usr_c', 'https://brand.example/account/projects/prj_1'],
      ['org_v', 'https://pro.brand.example/projects/prj_1'],
    ]);
  });

  it('tells the customer their inspection report is ready, linked to the project', () => {
    expect(
      routesFor(
        event('projects.inspection_report.approved.v1', {
          projectId: 'prj_1',
          reportId: 'pir_1',
          customerId: 'usr_c',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.inspection_report_ready',
        recipients: ['usr_c'],
        variables: { link: 'https://brand.example/account/projects/prj_1' },
      },
    ]);
  });

  it('sends a question on a quote line to its vendor and the answer to the customer', () => {
    const data = {
      projectId: 'prj_1',
      quoteId: 'pqt_1',
      lineRef: '1.2',
      messageId: 'pqq_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
    };
    expect(
      routesFor(
        event('projects.quote_question.posted.v1', { ...data, authorKind: 'customer' }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.quote_question',
        recipients: ['org_v'],
        variables: { link: 'https://pro.brand.example/projects/prj_1/questions' },
      },
    ]);
    expect(
      routesFor(
        event('projects.quote_question.posted.v1', { ...data, authorKind: 'vendor' }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.quote_answer',
        recipients: ['usr_c'],
        variables: { link: 'https://brand.example/account/projects/prj_1/quotes' },
      },
    ]);
  });

  it('asks the customer to approve a completed milestone and to review a change', () => {
    const completed = {
      projectId: 'prj_1',
      milestoneId: 'pms_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
      autoReleaseAt: '2026-10-22T06:00:00.000Z',
    };
    const approve = [
      {
        templateKey: 'project.milestone_completed',
        recipients: ['usr_c'],
        variables: {
          autoReleaseAt: '2026-10-22T06:00:00.000Z',
          link: 'https://brand.example/account/projects/prj_1',
        },
      },
    ];
    expect(routesFor(event('projects.milestone.completed.v1', completed), DOMAINS)).toEqual(
      approve,
    );
    // v2 adds the due date for the KPIs; the customer hears the same.
    expect(
      routesFor(
        event('projects.milestone.completed.v2', { ...completed, dueOn: '2026-10-20' }),
        DOMAINS,
      ),
    ).toEqual(approve);
    expect(
      routesFor(
        event('projects.change.proposed.v1', {
          projectId: 'prj_1',
          changeId: 'pcr_1',
          customerId: 'usr_c',
          vendorOrgId: 'org_v',
          priceImpactPaise: '-5000',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'project.change_proposed',
        recipients: ['usr_c'],
        variables: { link: 'https://brand.example/account/projects/prj_1' },
      },
    ]);
  });

  it('tells the vendor of a revision request it has, and the customer of a decline (TP-08)', () => {
    const vendorLink = 'https://pro.brand.example/projects/prj_1';
    const customerLink = 'https://brand.example/account/projects/prj_1';
    const routes = (type: string, data: object) => routesFor(event(type, data), DOMAINS);
    const asked = {
      projectId: 'prj_1',
      requestId: 'prv_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
      phase: 'pre_contract',
      reasonCode: 'price',
    };
    // Straight to the vendor without triage; with triage, nobody until Ops forward it.
    expect(routes('projects.revision.requested.v1', { ...asked, triage: false })).toEqual([
      {
        templateKey: 'project.revision_requested',
        recipients: ['org_v'],
        variables: { postContract: false, link: vendorLink },
      },
    ]);
    expect(routes('projects.revision.requested.v1', { ...asked, triage: true })).toEqual([]);
    const { reasonCode: _reasonCode, ...ids } = asked;
    const decided = { ...ids, phase: 'post_contract', forwarded: true };
    expect(routes('projects.revision.decided.v1', { ...decided, outcome: 'forwarded' })).toEqual([
      {
        templateKey: 'project.revision_requested',
        recipients: ['org_v'],
        variables: { postContract: true, link: vendorLink },
      },
    ]);
    expect(
      routes('projects.revision.decided.v1', {
        ...decided,
        outcome: 'declined_by_ops',
        forwarded: false,
      }),
    ).toEqual([
      {
        templateKey: 'project.revision_declined',
        recipients: ['usr_c'],
        variables: { postContract: true, link: customerLink },
      },
    ]);
    expect(routes('projects.revision.decided.v1', { ...decided, outcome: 'withdrawn' })).toEqual([
      {
        templateKey: 'project.revision_withdrawn',
        recipients: ['org_v'],
        variables: { postContract: true, link: vendorLink },
      },
    ]);
    // Withdrawn before the vendor had it, answered (the quote or change says so) or lapsed: none.
    for (const [outcome, forwarded] of [
      ['withdrawn', false],
      ['answered', true],
      ['lapsed', true],
    ] as const) {
      expect(routes('projects.revision.decided.v1', { ...decided, outcome, forwarded })).toEqual(
        [],
      );
    }

    // A change the customer rejects reaches the vendor; accepted (the contract message) or
    // withdrawn by the vendor itself, nobody.
    const change = {
      projectId: 'prj_1',
      changeId: 'pcr_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
    };
    expect(routes('projects.change.decided.v1', { ...change, outcome: 'rejected' })).toEqual([
      {
        templateKey: 'project.change_rejected',
        recipients: ['org_v'],
        variables: { link: vendorLink },
      },
    ]);
    expect(routes('projects.change.decided.v1', { ...change, outcome: 'accepted' })).toEqual([]);
    expect(routes('projects.change.decided.v1', { ...change, outcome: 'withdrawn' })).toEqual([]);
  });

  it('tells each side of a project’s completion, cancellation and issues (TP-09)', () => {
    const ids = { projectId: 'prj_1', customerId: 'usr_c', vendorOrgId: 'org_v' };
    const customerLink = 'https://brand.example/account/projects/prj_1';
    const reviewLink = 'https://brand.example/account/projects/prj_1/review';
    const vendorLink = 'https://pro.brand.example/projects/prj_1';
    const routes = (type: string, data: object) => routesFor(event(type, data), DOMAINS);

    // Completion: the customer is asked to review, the vendor to rate; one reminder later.
    expect(routes('projects.project.completed.v1', ids)).toEqual([
      { templateKey: 'project.completed', recipients: ['usr_c'], variables: { link: reviewLink } },
      {
        templateKey: 'project.completed_vendor',
        recipients: ['org_v'],
        variables: { link: vendorLink },
      },
    ]);
    expect(routes('projects.review.reminder.v1', ids)).toEqual([
      {
        templateKey: 'project.review_reminder',
        recipients: ['usr_c'],
        variables: { link: reviewLink },
      },
    ]);

    // A permit's reminder (permits.md PM6): the business always, the customer when they file it.
    const permit = {
      projectId: 'prj_1',
      permitId: 'pmi_1',
      vendorOrgId: 'org_v',
      customerId: null,
      kind: 'due',
      name: 'Building plan sanction',
      on: '2026-10-27',
      daysLeft: 14,
    };
    const permitVariables = {
      permitName: 'Building plan sanction',
      on: '2026-10-27',
      daysLeft: 14,
      expiry: false,
    };
    expect(routes('projects.permit.reminder.v1', permit)).toEqual([
      {
        templateKey: 'project.permit_reminder_vendor',
        recipients: ['org_v'],
        variables: { ...permitVariables, link: vendorLink },
      },
    ]);
    expect(
      routes('projects.permit.reminder.v1', { ...permit, customerId: 'usr_c', kind: 'expiry' }),
    ).toEqual([
      {
        templateKey: 'project.permit_reminder_vendor',
        recipients: ['org_v'],
        variables: { ...permitVariables, expiry: true, link: vendorLink },
      },
      {
        templateKey: 'project.permit_reminder',
        recipients: ['usr_c'],
        variables: { ...permitVariables, expiry: true, link: customerLink },
      },
    ]);

    // A cancel reaches the side that did not make it: Ops' reaches both, the customer's the vendor.
    const cancelled = { ...ids, fromStatus: 'contracted', refunding: true };
    expect(routes('projects.project.cancelled.v1', { ...cancelled, by: 'staff' })).toEqual([
      {
        templateKey: 'project.cancelled',
        recipients: ['usr_c'],
        variables: { refunding: true, link: customerLink },
      },
      {
        templateKey: 'project.cancelled_vendor',
        recipients: ['org_v'],
        variables: { link: vendorLink },
      },
    ]);
    expect(
      routes('projects.project.cancelled.v1', { ...cancelled, by: 'customer' }).map(
        (r) => r.templateKey,
      ),
    ).toEqual(['project.cancelled_vendor']);
    // Before a contract there is no vendor to tell, and the customer cancelled it themselves.
    expect(
      routes('projects.project.cancelled.v1', {
        ...cancelled,
        vendorOrgId: null,
        fromStatus: 'quoting',
        refunding: false,
        by: 'customer',
      }),
    ).toEqual([]);

    // A schedule's slip reaches the customer, the vendor and Support, dates only (delay-terms.md D7).
    const slipped = {
      projectId: 'prj_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
      slipDays: 6,
      forecastFinish: '2026-12-14',
      baselineFinish: '2026-12-05',
      agreedOn: null,
    };
    const dates = {
      slipDays: 6,
      forecastFinish: '2026-12-14',
      baselineFinish: '2026-12-05',
      agreedOn: null,
    };
    expect(routes('projects.schedule.slipped.v1', slipped)).toEqual([
      {
        templateKey: 'project.schedule_slipped',
        recipients: ['usr_c'],
        variables: { ...dates, link: customerLink },
      },
      {
        templateKey: 'project.schedule_slipped_vendor',
        recipients: ['org_v'],
        variables: { ...dates, link: vendorLink },
      },
      {
        templateKey: 'project.schedule_slipped_staff',
        recipients: ['list:support'],
        variables: { ...dates, link: 'https://ops.brand.example/projects/prj_1' },
      },
    ]);

    // A serious site incident tells the business's owners: the India day, never the words.
    expect(
      routes('projects.safety.incident_reported.v1', {
        incidentId: 'psi_1',
        projectId: 'prj_1',
        vendorOrgId: 'org_v',
        kind: 'near_miss',
        severity: 'fatal',
        occurredAt: '2026-12-04T20:00:00.000Z',
      }),
    ).toEqual([
      {
        templateKey: 'project.safety_incident_vendor',
        recipients: ['org_v'],
        variables: { nearMiss: true, fatal: true, occurredOn: '2026-12-05', link: vendorLink },
      },
    ]);

    // An issue reaches the vendor and Support; its decision both parties, with how it ended.
    const milestone = { ...ids, milestoneId: 'pms_1' };
    expect(routes('projects.milestone.issue_raised.v1', milestone)).toEqual([
      {
        templateKey: 'project.issue_raised',
        recipients: ['org_v'],
        variables: { link: vendorLink },
      },
      {
        templateKey: 'project.issue_raised_staff',
        recipients: ['list:support'],
        variables: { link: 'https://ops.brand.example/projects/prj_1' },
      },
    ]);
    const decided = (outcome: string) =>
      routes('projects.milestone.issue_resolved.v1', { ...milestone, outcome }).map((r) => [
        r.templateKey,
        r.recipients[0],
        r.variables,
      ]);
    expect(decided('released')).toEqual([
      [
        'project.issue_resolved',
        'usr_c',
        { fullRelease: true, fullRefund: false, link: customerLink },
      ],
      [
        'project.issue_resolved_vendor',
        'org_v',
        { fullRelease: true, fullRefund: false, link: vendorLink },
      ],
    ]);
    expect(decided('refunded').map(([, , v]) => v)).toEqual([
      { fullRelease: false, fullRefund: true, link: customerLink },
      { fullRelease: false, fullRefund: true, link: vendorLink },
    ]);
    expect(decided('split').map(([, , v]) => v)).toEqual([
      { fullRelease: false, fullRefund: false, link: customerLink },
      { fullRelease: false, fullRefund: false, link: vendorLink },
    ]);
  });

  it('acknowledges a request the customer made, and tells them of one Ops started (TP-19, FG-10)', () => {
    const requested = {
      projectId: 'prj_1',
      serviceCode: 'tiling',
      path: 'quote',
      customerId: 'usr_c',
      by: 'customer',
    };
    const routes = (data: object) =>
      routesFor(event('projects.project.requested.v2', data), DOMAINS);
    expect(routes(requested)).toEqual([
      {
        templateKey: 'project.requested',
        recipients: ['usr_c'],
        variables: { packagePath: false, link: 'https://brand.example/account/projects/prj_1' },
      },
    ]);
    expect(routes({ ...requested, path: 'package' })[0]?.variables['packagePath']).toBe(true);
    // Staff started it from a CRM lead: the customer is told it was started for them (FG-10 H9).
    expect(routes({ ...requested, by: 'staff' })).toEqual([
      {
        templateKey: 'project.started_for_you',
        recipients: ['usr_c'],
        variables: { link: 'https://brand.example/account/projects/prj_1' },
      },
    ]);
    // v1 never names the customer, so it is still routed nowhere.
    const v1 = { projectId: 'prj_1', serviceCode: 'tiling', path: 'quote' };
    expect(routesFor(event('projects.project.requested.v1', v1), DOMAINS)).toEqual([]);
  });

  it('words a quote replacing one the customer had as revised, v1 and v2 alike (TP-19)', () => {
    const quote = {
      projectId: 'prj_1',
      quoteId: 'pqt_1',
      customerId: 'usr_c',
      vendorOrgId: 'org_v',
    };
    const link = 'https://brand.example/account/projects/prj_1/quotes';
    const keyOf = (type: string, data: object) => {
      const routes = routesFor(event(type, { ...quote, ...data }), DOMAINS);
      expect(routes.map((r) => [r.recipients, r.variables])).toEqual([[['usr_c'], { link }]]);
      return routes[0]!.templateKey;
    };
    // v2 says whether the customer had a version: a vendor's second version after Ops returned
    // its first is the first the customer sees, so it is new to them.
    expect(keyOf('projects.quote.sent.v2', { version: 2, revised: false })).toBe(
      'project.quote_received',
    );
    expect(keyOf('projects.quote.sent.v2', { version: 3, revised: true })).toBe(
      'project.quote_revised',
    );
    // v1, queued before v2, knows only the version.
    expect(keyOf('projects.quote.sent.v1', { version: 1 })).toBe('project.quote_received');
    expect(keyOf('projects.quote.sent.v1', { version: 2 })).toBe('project.quote_revised');
  });

  it('tells a vendor whose quote lost, and nobody else, without the winner (TP-19)', () => {
    const routes = routesFor(
      event('projects.quote.not_selected.v1', {
        projectId: 'prj_1',
        quoteId: 'pqt_2',
        vendorOrgId: 'org_lost',
      }),
      DOMAINS,
    );
    expect(routes).toEqual([
      {
        templateKey: 'project.quote_not_selected',
        recipients: ['org_lost'],
        variables: { link: 'https://pro.brand.example/' },
      },
    ]);
  });

  it('tells both parties the contract is signed, and names a funded milestone (TP-10)', () => {
    const ids = { projectId: 'prj_1', customerId: 'usr_c', vendorOrgId: 'org_v' };
    const customerLink = 'https://brand.example/account/projects/prj_1';
    const vendorLink = 'https://pro.brand.example/projects/prj_1';
    const routes = (type: string, data: object) => routesFor(event(type, data), DOMAINS);

    // Signed: the customer may pay the next milestone in, the vendor waits for it to be funded.
    expect(routes('projects.contract.signed.v1', { ...ids, contractId: 'pct_1' })).toEqual([
      {
        templateKey: 'project.contract_signed',
        recipients: ['usr_c'],
        variables: { link: customerLink },
      },
      {
        templateKey: 'project.contract_signed_vendor',
        recipients: ['org_v'],
        variables: { link: vendorLink },
      },
    ]);

    // Funded: the customer's receipt names the milestone; the vendor may start, without an amount.
    const funded = { ...ids, milestoneId: 'pms_1', position: 2, title: 'Tiling' };
    expect(routes('projects.milestone.funded.v1', { ...funded, amountPaise: '4720000' })).toEqual([
      {
        templateKey: 'hold.held',
        recipients: ['usr_c'],
        variables: {
          amount: { amountPaise: '4720000', currency: 'INR' },
          purposeLabel: 'Milestone 2: Tiling',
        },
      },
      {
        templateKey: 'project.milestone_funded',
        recipients: ['org_v'],
        variables: { position: 2, title: 'Tiling', link: vendorLink },
      },
    ]);
    // A milestone without a schedule name is named by its place.
    expect(
      routes('projects.milestone.funded.v1', { ...funded, title: '', amountPaise: '1' })[0]
        ?.variables['purposeLabel'],
    ).toBe('Milestone 2');

    // The milestone's own capture sends no receipt of its own: the funded event names it.
    const captured = {
      intentId: 'pi_1',
      holdId: 'hold_1',
      customerRef: 'usr_c',
      purposeRef: 'pms_1',
      amountPaise: '4720000',
    };
    expect(routes('payments.payment.captured.v1', { ...captured, purpose: 'milestone' })).toEqual(
      [],
    );
    const order = { ...captured, purpose: 'order', purposeRef: 'mto_1' };
    expect(routes('payments.payment.captured.v1', order)).toEqual([
      {
        templateKey: 'hold.held',
        recipients: ['usr_c'],
        variables: {
          amount: { amountPaise: '4720000', currency: 'INR' },
          purposeLabel: 'order mto_1',
        },
      },
    ]);
  });

  it('routes booking events to the customer, and to the vendor when one is booked', () => {
    const consult = {
      bookingId: 'bkg_1',
      type: 'consult',
      subjectRef: 'usr_c',
      vendorRef: null,
      startsAt: '2026-10-15T04:30:00.000Z',
      endsAt: '2026-10-15T05:00:00.000Z',
      joinUrl: 'https://brand.example/consult/bkg_1',
    };
    expect(routesFor(event('scheduling.booking.confirmed.v1', consult), DOMAINS)).toEqual([
      {
        templateKey: 'booking.confirmed',
        recipients: ['usr_c'],
        variables: {
          bookingLabel: 'video consultation',
          startsAt: '2026-10-15T04:30:00.000Z',
          joinUrl: 'https://brand.example/consult/bkg_1',
          link: 'https://brand.example/account/bookings/bkg_1',
        },
      },
    ]);
    const job = { ...consult, type: 'site_visit', vendorRef: 'org_v', joinUrl: null };
    expect(
      routesFor(event('scheduling.booking.confirmed.v1', job), DOMAINS).map((r) => [
        r.templateKey,
        r.recipients,
      ]),
    ).toEqual([
      ['booking.confirmed', ['usr_c']],
      ['booking.assigned', ['org_v']],
    ]);
    expect(
      routesFor(event('scheduling.booking.confirmed.v1', job), DOMAINS)[1]?.variables['link'],
    ).toBe('https://pro.brand.example/calendar/bkg_1');
    // A quick job's own events say what happened to it; only its reminders come from here.
    const quickJob = { ...job, type: 'quick_job' };
    for (const [type, extra] of [
      ['scheduling.booking.confirmed.v1', {}],
      ['scheduling.booking.rescheduled.v1', { previousBookingId: 'bkg_0' }],
      ['scheduling.booking.cancelled.v1', { cancelledBy: 'system' }],
    ] as const) {
      expect(routesFor(event(type, { ...quickJob, ...extra }), DOMAINS)).toEqual([]);
    }
    expect(
      routesFor(event('scheduling.booking.reminder.v1', { ...quickJob, lead: '1h' }), DOMAINS).map(
        (r) => [r.templateKey, r.variables['bookingLabel']],
      ),
    ).toEqual([['booking.reminder', 'job']]);
    for (const [type, extra, template] of [
      ['scheduling.booking.rescheduled.v1', { previousBookingId: 'bkg_0' }, 'booking.rescheduled'],
      ['scheduling.booking.cancelled.v1', { cancelledBy: 'customer' }, 'booking.cancelled'],
      ['scheduling.booking.reminder.v1', { lead: '1h' }, 'booking.reminder'],
    ] as const) {
      const routes = routesFor(event(type, { ...job, type: 'site_visit', ...extra }), DOMAINS);
      expect(routes.map((r) => r.templateKey)).toEqual([template, template]);
      expect(routes[0]?.variables['bookingLabel']).toBe('site visit');
    }
  });

  it('tells the customer and the vendor of each step of a quick job', () => {
    const job = { jobId: 'qjb_1', customerId: 'usr_c', vendorOrgId: 'org_v' };
    const startsAt = '2026-10-16T05:30:00.000Z';
    const routes = (type: string, data: object) =>
      routesFor(event(type, data), DOMAINS).map((r) => [
        r.templateKey,
        r.recipients[0],
        r.variables['link'],
        r.variables['startsAt'] ?? r.variables['autoReleaseAt'] ?? null,
      ]);
    const customerLink = 'https://brand.example/account/jobs/qjb_1';
    const vendorLink = 'https://pro.brand.example/quick-jobs/qjb_1';
    // Taken off the vendor or cancelled, the job is no longer theirs to open: their list instead.
    const vendorList = 'https://pro.brand.example/jobs';
    expect(
      routes('projects.quick_job.booked.v1', { ...job, serviceCode: 'tiling', startsAt }),
    ).toEqual([['job.booked', 'usr_c', customerLink, startsAt]]);
    expect(routes('projects.quick_job.assigned.v1', { ...job, startsAt })).toEqual([
      ['job.assigned', 'org_v', vendorLink, startsAt],
    ]);
    expect(routes('projects.quick_job.accepted.v1', { ...job, startsAt })).toEqual([
      ['job.accepted', 'usr_c', customerLink, startsAt],
    ]);
    expect(
      routes('projects.quick_job.declined.v1', { jobId: 'qjb_1', vendorOrgId: 'org_v' }),
    ).toEqual([]);
    const autoReleaseAt = '2026-10-19T08:00:00.000Z';
    expect(routes('projects.quick_job.completed.v1', { ...job, autoReleaseAt })).toEqual([
      ['job.completed', 'usr_c', customerLink, autoReleaseAt],
    ]);
    // TP-09: the vendor hears of an issue on its job; the issue itself never travels.
    expect(routes('projects.quick_job.issue_raised.v1', job)).toEqual([
      ['job.issue_raised', 'org_v', vendorLink, null],
    ]);
    expect(
      routes('projects.quick_job.unassigned.v1', {
        jobId: 'qjb_1',
        vendorOrgId: 'org_v',
        startsAt,
      }),
    ).toEqual([['job.cancelled_vendor', 'org_v', vendorList, startsAt]]);
    expect(routes('projects.quick_job.released.v1', { ...job, payoutIds: ['pay_1'] })).toEqual([
      ['job.review', 'usr_c', 'https://brand.example/account/jobs/qjb_1/review', null],
    ]);
    expect(routes('projects.quick_job.cancelled.v1', { ...job, by: 'customer', startsAt })).toEqual(
      [
        ['job.cancelled', 'usr_c', customerLink, startsAt],
        ['job.cancelled_vendor', 'org_v', vendorList, startsAt],
      ],
    );
    expect(
      routes('projects.quick_job.cancelled.v1', {
        ...job,
        vendorOrgId: null,
        by: 'system',
        startsAt,
      }),
    ).toEqual([['job.cancelled', 'usr_c', customerLink, startsAt]]);
    // RFQs (rfqs.md §5): the buyer hears of a bid.
    expect(
      routes('commerce.rfq.bid_submitted.v1', {
        rfqId: 'rfq_1',
        bidId: 'rfb_1',
        customerId: 'usr_c',
        sellerOrgId: 'org_s',
      }),
    ).toEqual([['marketplace.rfq_bid', 'usr_c', 'https://brand.example/account/rfqs/rfq_1', null]]);
    // Need-by schedules (need-by.md N4, TD-23): the business's owners hear of rows to order.
    expect(
      routesFor(
        event('commerce.boq.schedule_alerted.v1', {
          boqId: 'boq_1',
          buyerOrgId: 'org_t',
          raisedOn: '2026-10-13',
          overdue: 2,
          atRisk: 1,
          leadTimeUnknown: 0,
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'marketplace.boq_schedule_alert',
        recipients: ['org_t'],
        variables: {
          overdue: 2,
          atRisk: 1,
          leadTimeUnknown: 0,
          link: 'https://brand.example/account/boqs/boq_1/schedule?for=org_t',
        },
      },
    ]);
    // GSTR-2B reconciliation (gstr2b-reconciliation.md G-N1, FG-29): the owners, the count only.
    expect(
      routesFor(
        event('commerce.itc_reconciliation.at_risk.v1', {
          orgId: 'org_t',
          period: '2026-10',
          importId: 'gbi_1',
          count: 3,
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'commerce.gstr2b_at_risk',
        recipients: ['org_t'],
        variables: {
          count: 3,
          period: '2026-10',
          link: 'https://brand.example/account/purchases/gstr2b/2026-10?for=org_t',
        },
      },
    ]);
    // Supplier credit (supplier-credit.md D13, TD-17): a reminder to the buying business, by day.
    const reminder = (overdue: boolean, msme?: boolean) =>
      routesFor(
        event('commerce.supplier_credit.reminder.v1', {
          accountId: 'cca_01M4T000000000000000000001',
          entryId: 'cce_01M4T000000000000000000001',
          orderId: 'mto_01M4T000000000000000000001',
          supplierOrgId: 'org_s',
          buyerOrgId: 'org_t',
          supplierName: 'Sharma Traders',
          owedPaise: '250000',
          dueOn: '2026-12-01',
          offsetDays: overdue ? 3 : -3,
          overdue,
          ...(msme === undefined ? {} : { msme }),
        }),
        DOMAINS,
      );
    expect(reminder(false)).toEqual([
      {
        templateKey: 'marketplace.supplier_credit_due',
        recipients: ['org_t'],
        variables: {
          amount: { amountPaise: '250000', currency: 'INR' },
          supplier: 'Sharma Traders',
          dueOn: '2026-12-01',
          link: 'https://brand.example/account/purchases/credit?for=org_t',
        },
      },
    ]);
    expect(reminder(true)[0]?.templateKey).toBe('marketplace.supplier_credit_overdue');
    // FG-03 (msme-payments.md MP4): an MSME supplier's order has its own words; absent is not one.
    expect(reminder(false, false)[0]?.templateKey).toBe('marketplace.supplier_credit_due');
    expect(reminder(false, true)[0]?.templateKey).toBe('marketplace.supplier_credit_msme_due');
    expect(reminder(true, true)[0]?.templateKey).toBe('marketplace.supplier_credit_msme_overdue');
    expect(reminder(true, true)[0]?.variables).toEqual(reminder(true)[0]?.variables);
    // Installations (installation.md §5): a time to choose once delivered, or cancelled before.
    expect(
      routes('projects.quick_job.schedulable.v1', {
        jobId: 'qjb_1',
        customerId: 'usr_c',
        orderId: 'mto_1',
      }),
    ).toEqual([['job.installation_schedulable', 'usr_c', customerLink, null]]);
    expect(
      routes('projects.quick_job.cancelled.v1', {
        ...job,
        vendorOrgId: null,
        by: 'system',
        startsAt: null,
      }),
    ).toEqual([['job.installation_cancelled', 'usr_c', customerLink, null]]);
    expect(
      routesFor(
        event('payments.payment.captured.v1', {
          intentId: 'pi_1',
          holdId: 'hold_1',
          customerRef: 'usr_c',
          purpose: 'quick_job',
          purposeRef: 'qjb_1',
          amountPaise: '106200',
        }),
        DOMAINS,
      )[0]?.variables['purposeLabel'],
    ).toBe('job qjb_1');
  });

  it('routes materials orders to the seller, the customer and Finance (materials-orders.md §6)', () => {
    const order = { orderId: 'mto_1', customerId: 'usr_c', sellerOrgId: 'org_s' };
    const seen = (type: string, data: object) =>
      routesFor(event(type, data), DOMAINS).map((r) => [
        r.templateKey,
        r.recipients[0],
        r.variables['link'],
      ]);
    const customer = 'https://brand.example/account/materials-orders/mto_1';
    const seller = 'https://seller.brand.example/orders/mto_1';
    expect(seen('commerce.materials_order.paid.v1', order)).toEqual([
      ['materials.order_received', 'org_s', seller],
    ]);
    expect(seen('commerce.materials_order.paid.v2', { ...order, projectId: 'prj_1' })).toEqual([
      ['materials.order_received', 'org_s', seller],
    ]);
    expect(
      seen('commerce.materials_order.confirmed.v1', { ...order, promisedDate: '2026-10-16' }),
    ).toEqual([['materials.order_confirmed', 'usr_c', customer]]);
    expect(seen('commerce.materials_order.dispatched.v1', order)).toEqual([
      ['materials.order_dispatched', 'usr_c', customer],
    ]);
    const delivered = routesFor(
      event('commerce.materials_order.delivered.v1', {
        ...order,
        releaseAt: '2026-10-22T06:00:00.000Z',
        claimBy: '2026-10-17T06:00:00.000Z',
      }),
      DOMAINS,
    );
    expect(delivered[0]?.variables['claimBy']).toBe('2026-10-17T06:00:00.000Z');
    expect(seen('commerce.materials_order.claim_raised.v1', order)).toEqual([
      ['materials.claim_raised', 'org_s', seller],
    ]);
    expect(
      seen('commerce.materials_order.claim_resolved.v1', {
        ...order,
        outcome: 'refund',
        refundPaise: '236000',
      }),
    ).toEqual([
      ['materials.claim_resolved', 'usr_c', customer],
      ['materials.claim_resolved', 'org_s', seller],
      // Finance open the order in Ops, not the customer's page (FI-13).
      [
        'materials.claim_refund_due',
        'list:finance',
        `${DOMAINS.ops}/queues/materials-orders/mto_1`,
      ],
    ]);
    expect(
      seen('commerce.materials_order.claim_resolved.v1', {
        ...order,
        outcome: 'reject',
        refundPaise: null,
      }),
    ).toHaveLength(2);
    expect(
      seen('commerce.materials_order.released.v1', { ...order, payoutIds: ['pay_1'] }),
    ).toEqual([['materials.order_released', 'org_s', seller]]);
    expect(seen('commerce.materials_order.cancelled.v1', { ...order, by: 'seller' })).toEqual([
      ['materials.order_cancelled', 'usr_c', customer],
      ['materials.order_cancelled', 'org_s', seller],
    ]);
    expect(
      seen('commerce.materials_order.cancelled.v1', { ...order, sellerOrgId: null, by: 'system' }),
    ).toHaveLength(1);
  });

  it('routes marketplace orders to the customer, the seller and Finance (marketplace-orders.md §5)', () => {
    const part = {
      orderId: 'mto_1',
      checkoutId: 'chk_1',
      customerId: 'usr_c',
      sellerOrgId: 'org_s',
    };
    const seen = (type: string, data: object) =>
      routesFor(event(type, data), DOMAINS).map((r) => [
        r.templateKey,
        r.recipients[0],
        r.variables['link'],
      ]);
    const customer = 'https://brand.example/account/orders/chk_1';
    const seller = 'https://seller.brand.example/seller-orders/mto_1';
    const placed = routesFor(
      event('commerce.checkout.paid.v1', {
        checkoutId: 'chk_1',
        customerId: 'usr_c',
        orderIds: ['mto_1'],
        totalPaise: '1449512',
      }),
      DOMAINS,
    );
    expect(placed.map((r) => [r.templateKey, r.recipients[0], r.variables['amount']])).toEqual([
      ['marketplace.order_placed', 'usr_c', { amountPaise: '1449512', currency: 'INR' }],
    ]);
    // With a promotion, the customer is told what they paid (promotions.md §2).
    const promoted = routesFor(
      event('commerce.checkout.paid.v1', {
        checkoutId: 'chk_1',
        customerId: 'usr_c',
        orderIds: ['mto_1'],
        totalPaise: '1449512',
        payPaise: '1399512',
      }),
      DOMAINS,
    );
    expect(promoted[0]?.variables['amount']).toEqual({ amountPaise: '1399512', currency: 'INR' });
    // v2 (R2-69, with {Brand}'s contribution) sends the same message.
    const v2 = routesFor(
      event('commerce.checkout.paid.v2', {
        checkoutId: 'chk_1',
        customerId: 'usr_c',
        orderIds: ['mto_1'],
        totalPaise: '1449512',
        payPaise: '1399512',
        discountPaise: '50000',
      }),
      DOMAINS,
    );
    expect(v2.map((r) => [r.templateKey, r.recipients[0], r.variables['amount']])).toEqual([
      ['marketplace.order_placed', 'usr_c', { amountPaise: '1399512', currency: 'INR' }],
    ]);
    expect(
      seen('commerce.seller_order.paid.v1', { ...part, acceptBy: '2026-10-14T06:00:00.000Z' }),
    ).toEqual([['marketplace.order_received', 'org_s', seller]]);
    expect(
      seen('commerce.seller_order.accepted.v1', { ...part, promisedDate: '2026-10-16' }),
    ).toEqual([['marketplace.order_accepted', 'usr_c', customer]]);
    expect(seen('commerce.seller_order.dispatched.v1', part)).toEqual([
      ['marketplace.order_dispatched', 'usr_c', customer],
    ]);
    const delivered = routesFor(
      event('commerce.seller_order.delivered.v1', {
        ...part,
        releaseAt: '2026-10-23T10:30:00.000Z',
        claimBy: '2026-10-23T10:30:00.000Z',
        returnBy: '2026-10-23T10:30:00.000Z',
      }),
      DOMAINS,
    );
    expect(delivered[0]?.variables).toMatchObject({ returnBy: '2026-10-23T10:30:00.000Z' });
    expect(seen('commerce.seller_order.cancelled.v1', { ...part, by: 'customer' })).toEqual([
      ['marketplace.order_cancelled', 'usr_c', customer],
      ['marketplace.order_cancelled_seller', 'org_s', seller],
    ]);
    expect(seen('commerce.seller_order.cancelled.v1', { ...part, by: 'seller' })).toHaveLength(1);
    // Supplier fulfilment (supplier-fulfilment.md F6, F7, TD-09): the buyer hears of a delay with
    // its new date, of a failed attempt, and of an extra charge to decide; the seller of none.
    const trouble = { ...part, exceptionId: 'oex_1' };
    const delayed = routesFor(
      event('commerce.seller_order.trouble_raised.v1', {
        ...trouble,
        kind: 'supplier_delay',
        expectedDate: '2026-10-20',
      }),
      DOMAINS,
    );
    expect(delayed).toMatchObject([
      {
        templateKey: 'marketplace.order_delayed',
        recipients: ['usr_c'],
        variables: { expectedDate: '2026-10-20', link: customer },
      },
    ]);
    for (const kind of ['delivery_failed', 'recipient_unavailable']) {
      expect(
        seen('commerce.seller_order.trouble_raised.v1', { ...trouble, kind, expectedDate: null }),
      ).toEqual([['marketplace.delivery_attempt_failed', 'usr_c', customer]]);
    }
    const extra = routesFor(
      event('commerce.seller_order.extra_proposed.v1', {
        ...part,
        extraId: 'oxc_1',
        amountPaise: '50000',
      }),
      DOMAINS,
    );
    expect(extra).toMatchObject([
      {
        templateKey: 'marketplace.order_extra_proposed',
        recipients: ['usr_c'],
        variables: { amount: { amountPaise: '50000', currency: 'INR' }, link: customer },
      },
    ]);
    const refund = routesFor(
      event('commerce.seller_order.refund_started.v1', {
        ...part,
        amountPaise: '236000',
        expectedBy: '2026-11-03',
        cause: 'returned',
      }),
      DOMAINS,
    );
    expect(refund[0]).toMatchObject({
      templateKey: 'marketplace.refund_started',
      variables: { amount: { amountPaise: '236000' }, expectedBy: '2026-11-03' },
    });
    // samples.md S6: the sample fee coming back goes to the customer, linking to the order.
    const sampleFee = routesFor(
      event('commerce.sample.refund_started.v1', {
        sampleRefundId: 'smr_1',
        orderId: part.orderId,
        checkoutId: part.checkoutId,
        customerId: part.customerId,
        amountPaise: '35400',
        expectedBy: '2026-11-03',
      }),
      DOMAINS,
    );
    expect(sampleFee).toHaveLength(1);
    expect(sampleFee[0]).toMatchObject({
      templateKey: 'marketplace.sample_refund_started',
      recipients: [part.customerId],
      variables: { amount: { amountPaise: '35400' }, expectedBy: '2026-11-03' },
    });
    expect(
      seen('commerce.seller_order.return_requested.v1', {
        ...part,
        returnId: 'ret_1',
        outcome: 'refund',
      }),
    ).toEqual([['marketplace.return_requested', 'org_s', seller]]);
    expect(seen('commerce.seller_order.claim_raised.v1', part)).toEqual([
      ['marketplace.claim_raised', 'org_s', seller],
    ]);
    expect(
      seen('commerce.seller_order.claim_resolved.v1', {
        ...part,
        outcome: 'refund',
        refundPaise: '236000',
      }),
    ).toEqual([
      ['marketplace.claim_resolved', 'usr_c', customer],
      ['marketplace.claim_resolved', 'org_s', seller],
      // Finance open the seller's part in Ops, not the customer's page (FI-13).
      ['marketplace.claim_refund_due', 'list:finance', `${DOMAINS.ops}/marketplace/orders/mto_1`],
    ]);
    expect(seen('commerce.seller_order.released.v1', { ...part, payoutIds: ['pay_1'] })).toEqual([
      ['marketplace.order_released', 'org_s', seller],
    ]);
    expect(
      seen('commerce.checkout.lapsed.v1', { checkoutId: 'chk_1', customerId: 'usr_c' }),
    ).toEqual([]);
  });

  it('tells the seller its stock is running low (offers.md §5)', () => {
    const routes = routesFor(
      event('commerce.offer.low_stock.v1', {
        offerId: 'cpi_1',
        sellerOrgId: 'org_s',
        variantId: 'var_1',
        locationId: null,
      }),
      DOMAINS,
    );
    expect(routes.map((r) => [r.templateKey, r.recipients, r.variables['link']])).toEqual([
      ['commerce.offer_low_stock', ['org_s'], 'https://seller.brand.example/offers/cpi_1'],
    ]);
  });

  it('routes every payments event to its template and recipients', () => {
    const hold = {
      holdId: 'hold_1',
      customerRef: 'usr_c',
      purpose: 'milestone',
      purposeRef: 'ms_2',
    };
    expect(
      routesFor(
        event('payments.hold.released.v1', {
          ...hold,
          payeeRef: 'org_v',
          releasedPaise: '500',
          payoutIds: [],
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'hold.released',
        recipients: ['usr_c'],
        variables: {
          amount: { amountPaise: '500', currency: 'INR' },
          purposeLabel: 'milestone ms_2',
        },
      },
    ]);
    expect(
      routesFor(
        event('payments.hold.refunded.v1', {
          ...hold,
          refundId: 'rf_1',
          amountPaise: '9',
          holdStatus: 'held',
        }),
        DOMAINS,
      )[0],
    ).toMatchObject({ templateKey: 'hold.refunded', recipients: ['usr_c'] });
    // A paid inspection (TF-13): named as such; its earning is {Brand}'s, so no "released" word.
    const inspection = { ...hold, purpose: 'inspection', purposeRef: 'pif_1' };
    expect(
      routesFor(
        event('payments.hold.refunded.v1', {
          ...inspection,
          refundId: 'rf_2',
          amountPaise: '9',
          holdStatus: 'refunded',
        }),
        DOMAINS,
      )[0]?.variables['purposeLabel'],
    ).toBe('site inspection pif_1');
    expect(
      routesFor(
        event('payments.hold.released.v1', {
          ...inspection,
          payeeRef: 'platform',
          releasedPaise: '500',
          payoutIds: [],
        }),
        DOMAINS,
      ),
    ).toEqual([]);
    expect(
      routesFor(
        event('payments.payout.failed.v1', {
          payoutId: 'pay_1',
          holdId: 'hold_1',
          payeeRef: 'org_v',
          amountPaise: '1',
          failureCode: 'x',
        }),
        DOMAINS,
      )[0],
    ).toMatchObject({ templateKey: 'payout.failed', recipients: ['org_v'] });
    expect(
      routesFor(
        event('payments.reconciliation.break_found.v1', {
          runId: 'rr_1',
          breakId: 'rb_1',
          kind: 'X',
          amountPaise: '1',
        }),
        DOMAINS,
      )[0]?.variables,
    ).toMatchObject({ runDate: '2026-10-13T00:30:00.000Z', kind: 'X' });
    // configuration.md §10 S5: the year's statutory settings due, to Finance.
    expect(
      routesFor(
        event('config.rules.due.v1', {
          financialYear: '2027-28',
          startsAt: '2027-03-31T18:30:00.000Z',
          keys: ['tax.gst_tcs.rate_bps', 'tax.tds.ecommerce.rate_bps'],
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'settings.rules_due',
        recipients: ['list:finance'],
        variables: {
          financialYear: '2027-28',
          startsAt: '2027-03-31T18:30:00.000Z',
          keys: 'tax.gst_tcs.rate_bps, tax.tds.ecommerce.rate_bps',
          count: 2,
        },
      },
    ]);
    // warranties.md §6: the wallet's messages to the customer, linking to the warranty.
    for (const [type, templateKey] of [
      ['aftersales.warranty.registered.v1', 'aftersales.warranty.registered'],
      ['aftersales.warranty.expiring.v1', 'aftersales.warranty.expiring'],
    ] as const) {
      expect(
        routesFor(
          event(type, {
            warrantyId: 'wty_1',
            customerId: 'usr_1',
            kind: 'product',
            title: 'Grey floor tile',
            endsOn: '2027-10-22',
          }),
          DOMAINS,
        ),
      ).toEqual([
        {
          templateKey,
          recipients: ['usr_1'],
          variables: {
            title: 'Grey floor tile',
            endsOn: '2027-10-22',
            link: 'https://brand.example/account/warranties/wty_1',
          },
        },
      ]);
    }
    // warranties.md §6 (R2-41): a claim to its vendor or seller, the revisit done to the
    // customer, and a missed deadline to Support, each linking to its own app.
    const srq = 'srq_01M4T000000000000000000001';
    for (const [route, link] of [
      ['vendor', `https://pro.brand.example/revisits/${srq}`],
      ['seller', `https://seller.brand.example/warranty-claims/${srq}`],
    ] as const) {
      expect(
        routesFor(
          event('aftersales.request.opened.v1', {
            requestId: srq,
            warrantyId: 'wty_1',
            route,
            partyOrgId: 'org_1',
            title: 'Floor tiling',
            respondBy: '2027-03-02T06:00:00.000Z',
          }),
          DOMAINS,
        ),
      ).toEqual([
        {
          templateKey: 'aftersales.request.opened',
          recipients: ['org_1'],
          variables: { title: 'Floor tiling', respondBy: '2027-03-02T06:00:00.000Z', link },
        },
      ]);
    }
    expect(
      routesFor(
        event('aftersales.request.done.v1', {
          requestId: srq,
          customerId: 'usr_1',
          title: 'Floor tiling',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'aftersales.request.done',
        recipients: ['usr_1'],
        variables: {
          title: 'Floor tiling',
          link: `https://brand.example/account/service-requests/${srq}`,
        },
      },
    ]);
    expect(
      routesFor(
        event('aftersales.request.sla_breached.v1', {
          requestId: srq,
          route: 'vendor',
          deadline: 'respond',
          dueAt: '2027-03-02T06:00:00.000Z',
          level: 1,
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'aftersales.request.sla_breached',
        recipients: ['list:support'],
        variables: {
          reference: srq,
          deadline: 'respond',
          dueAt: '2027-03-02T06:00:00.000Z',
          link: `https://ops.brand.example/aftersales/${srq}`,
        },
      },
    ]);
    // amc-plans.md §6: a plan's messages to the customer, linking to the plan.
    const link = 'https://brand.example/account/amc/amc_1';
    expect(
      routesFor(
        event('aftersales.amc.visit_due.v1', {
          subscriptionId: 'amc_1',
          customerId: 'usr_1',
          planName: 'AC care',
          visitNo: 2,
          dueOn: '2027-01-13',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'aftersales.amc.visit_due',
        recipients: ['usr_1'],
        variables: { planName: 'AC care', visitNo: 2, dueOn: '2027-01-13', link },
      },
    ]);
    expect(
      routesFor(
        event('aftersales.amc.renewal_due.v1', {
          subscriptionId: 'amc_1',
          customerId: 'usr_1',
          planName: 'AC care',
          endsOn: '2027-10-12',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'aftersales.amc.renewal_due',
        recipients: ['usr_1'],
        variables: { planName: 'AC care', endsOn: '2027-10-12', link },
      },
    ]);
    expect(
      routesFor(
        event('aftersales.amc.cancelled.v1', {
          subscriptionId: 'amc_1',
          customerId: 'usr_1',
          planName: 'AC care',
          by: 'customer',
          visitsRefunded: 2,
          refundPaise: '177001',
        }),
        DOMAINS,
      ),
    ).toEqual([
      {
        templateKey: 'aftersales.amc.cancelled',
        recipients: ['usr_1'],
        variables: {
          planName: 'AC care',
          visitsRefunded: 2,
          refund: { amountPaise: '177001', currency: 'INR' },
          link,
        },
      },
    ]);
    expect(
      routesFor(
        event('aftersales.amc.ended.v1', {
          subscriptionId: 'amc_1',
          customerId: 'usr_1',
          planName: 'AC care',
          visitsRefunded: 1,
          refundPaise: '88502',
        }),
        DOMAINS,
      ).map((r) => [r.templateKey, r.variables]),
    ).toEqual([
      [
        'aftersales.amc.ended',
        {
          planName: 'AC care',
          visitsRefunded: 1,
          refund: { amountPaise: '88502', currency: 'INR' },
          link,
        },
      ],
    ]);
    // A visit cancelled with its plan: only its confirmed vendor hears of it.
    expect(
      routesFor(
        event('projects.quick_job.cancelled.v1', {
          jobId: 'qjb_1',
          customerId: 'usr_1',
          vendorOrgId: 'org_1',
          by: 'customer',
          startsAt: '2026-11-02T04:30:00.000Z',
          amcSubscriptionId: 'amc_1',
        }),
        DOMAINS,
      ).map((r) => r.templateKey),
    ).toEqual(['job.cancelled_vendor']);
    expect(routesFor(event('identity.user.created.v1', { userId: 'usr_1' }), DOMAINS)).toEqual([]);
  });
});

describe('identity resolver', () => {
  it('asks Identity for parties and reads staff lists from config', async () => {
    const POST = vi.fn(async () => ({
      data: { recipients: [{ ref: 'usr_1', userId: 'usr_1', email: 'a@b.in', phone: null }] },
      response: { status: 200 },
    }));
    const resolver = identityResolver({ POST } as never, { finance: ['f@b.in'] });
    expect(await resolver.resolve(['list:finance'])).toEqual([
      { ref: 'list:finance', userId: null, email: 'f@b.in', phone: null },
    ]);
    expect(POST).not.toHaveBeenCalled();
    expect(await resolver.resolve(['usr_1', 'list:unknown'])).toHaveLength(1);
    expect(POST).toHaveBeenCalledWith('/internal/recipients', { body: { refs: ['usr_1'] } });
  });

  it('fails loudly when Identity does not answer', async () => {
    const POST = async () => ({ data: undefined, response: { status: 503 } });
    await expect(identityResolver({ POST } as never, {}).resolve(['usr_1'])).rejects.toThrow(/503/);
  });
});

describe('SES events', () => {
  it('maps complaints, deliveries and the older notification format; ignores soft bounces', () => {
    expect(
      sesStatuses(
        JSON.stringify({
          notificationType: 'Complaint',
          complaint: { complainedRecipients: [{ emailAddress: 'a@b.in' }] },
        }),
      ),
    ).toEqual([{ channel: 'email', source: 'ses', address: 'a@b.in', status: 'complaint' }]);
    expect(
      sesStatuses(
        JSON.stringify({
          eventType: 'Delivery',
          mail: { messageId: 'm1' },
          delivery: { recipients: ['a@b.in'] },
        }),
      ),
    ).toEqual([
      {
        channel: 'email',
        source: 'ses',
        providerMessageId: 'm1',
        address: 'a@b.in',
        status: 'delivered',
      },
    ]);
    expect(
      sesStatuses(JSON.stringify({ eventType: 'Bounce', bounce: { bounceType: 'Transient' } })),
    ).toEqual([]);
    expect(sesStatuses(JSON.stringify({ eventType: 'Send' }))).toEqual([]);
  });
});

describe('SNS verification', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const now = new Date('2026-10-13T06:00:00.000Z');
  const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:ses-events';
  const base: SnsMessage = {
    Type: 'Notification',
    MessageId: 'm1',
    TopicArn: TOPIC,
    Message: '{}',
    Subject: 'Amazon SES',
    Timestamp: now.toISOString(),
    SignatureVersion: '1',
    Signature: '',
    SigningCertURL: 'https://sns.ap-south-1.amazonaws.com/cert.pem',
  };
  const signed = (message: SnsMessage) => {
    const signer = createSign('RSA-SHA1');
    signer.update(canonicalString(message));
    return { ...message, Signature: signer.sign(privateKey, 'base64') };
  };

  it('verifies version 1 signatures with a subject and checks the topic', async () => {
    const options = { fetchCert: async () => pem, now, topicArn: TOPIC };
    expect(await verifySns(signed(base), options)).toEqual({ ok: true });
    expect(
      await verifySns(signed(base), {
        ...options,
        topicArn: 'arn:aws:sns:ap-south-1:123456789012:other',
      }),
    ).toEqual({ ok: false, reason: 'unexpected_topic' });
  });

  it('refuses everything without a configured topic, and a genuinely signed message from another account (SVC-14)', async () => {
    const options = { fetchCert: async () => pem, now };
    expect(await verifySns(signed(base), options)).toEqual({ ok: false, reason: 'no_topic' });
    // An attacker's own topic: AWS signs it, but it is not ours.
    const theirs = signed({ ...base, TopicArn: 'arn:aws:sns:ap-south-1:999999999999:ses-events' });
    expect(await verifySns(theirs, { ...options, topicArn: TOPIC })).toEqual({
      ok: false,
      reason: 'unexpected_account',
    });
  });

  it('confirms a subscription only to the configured topic (SVC-14)', () => {
    const url = (topic: string, action = 'ConfirmSubscription') =>
      `https://sns.ap-south-1.amazonaws.com/?Action=${action}&TopicArn=${encodeURIComponent(topic)}&Token=t`;
    expect(isSubscribeUrlFor(url(TOPIC), TOPIC)).toBe(true);
    expect(isSubscribeUrlFor(url('arn:aws:sns:ap-south-1:999999999999:x'), TOPIC)).toBe(false);
    expect(isSubscribeUrlFor(url(TOPIC, 'Subscribe'), TOPIC)).toBe(false);
    expect(isSubscribeUrlFor(url(TOPIC).replace('sns.', 'evil.'), TOPIC)).toBe(false);
    expect(isSubscribeUrlFor(undefined, TOPIC)).toBe(false);
  });

  it('parses SNS topic ARNs', () => {
    expect(parseTopicArn(TOPIC)).toEqual({
      region: 'ap-south-1',
      account: '123456789012',
      name: 'ses-events',
    });
    expect(parseTopicArn('arn:aws:sqs:ap-south-1:123456789012:q')).toBeNull();
    expect(parseTopicArn('arn:topic')).toBeNull();
  });

  it('accepts only https SNS hosts', () => {
    expect(isSnsUrl('https://sns.us-east-1.amazonaws.com/x.pem')).toBe(true);
    expect(isSnsUrl('http://sns.us-east-1.amazonaws.com/x.pem')).toBe(false);
    expect(isSnsUrl('https://sns.us-east-1.amazonaws.com.evil.com/x.pem')).toBe(false);
    expect(isSnsUrl('not a url')).toBe(false);
    expect(isSnsUrl(undefined)).toBe(false);
  });
});

describe('httpSns', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fetches each certificate once and surfaces HTTP failures', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('bad') ? new Response('', { status: 500 }) : new Response('PEM'),
    );
    vi.stubGlobal('fetch', fetchMock);
    const sns = httpSns('arn:topic');
    expect(sns.topicArn).toBe('arn:topic');
    expect(await sns.fetchCert('https://sns.x.amazonaws.com/a.pem')).toBe('PEM');
    expect(await sns.fetchCert('https://sns.x.amazonaws.com/a.pem')).toBe('PEM');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(sns.fetchCert('https://sns.x.amazonaws.com/bad.pem')).rejects.toThrow(/500/);
    await expect(sns.confirm('https://sns.x.amazonaws.com/bad')).rejects.toThrow(/500/);
    await sns.confirm('https://sns.x.amazonaws.com/ok');
  });
});

describe('push service allow-list (SVC-15)', () => {
  it('accepts the browsers’ push services only, never an address of our own network', () => {
    for (const ok of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-pn1p.notify.windows.com/w/?token=abc',
      'https://web.push.apple.com/QGx',
    ]) {
      expect(isPushServiceEndpoint(ok), ok).toBe(true);
    }
    for (const bad of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://user:pw@fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com.evil.example/x',
      'https://push.services.mozilla.com.evil.example/x',
      'https://evilnotify.windows.com/x',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.5/internal',
      'https://[::1]/x',
      'https://[fd00::1]/x',
      'https://core-api.internal/v1/admin',
      'not a url',
    ]) {
      expect(isPushServiceEndpoint(bad), bad).toBe(false);
    }
  });

  it('refuses at send time too, without contacting the address, and lets the dispatcher forget it', async () => {
    const send = vi.fn();
    const channel = webPushChannel(
      { publicKey: 'p', privateKey: 'k', subject: 'mailto:ops@brand.example' },
      send as never,
    );
    const to = JSON.stringify({
      endpoint: 'https://169.254.169.254/latest/meta-data/',
      keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
    });
    await expect(
      channel.send({ to, body: 'hi', idempotencyKey: 'k' } as never),
    ).rejects.toBeInstanceOf(SubscriptionGoneError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('sealed phone numbers (SVC-27)', () => {
  const key = Buffer.alloc(32, 7).toString('base64');

  it('opens what it sealed, including values sealed before the tag length was pinned', () => {
    const sealer = createSealer(key);
    expect(sealer.open(sealer.seal('+919876543210'))).toBe('+919876543210');
    // The format is unchanged: a 16-byte tag after the 12-byte IV.
    const raw = Buffer.from(sealer.seal('x').slice(3), 'base64');
    expect(raw.length).toBe(12 + 16 + 1);
    // Sealed the old way, without naming the tag length (Node's default is 16 bytes).
    const iv = Buffer.alloc(12, 2);
    const old = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
    const body = Buffer.concat([old.update('+911234567890', 'utf8'), old.final()]);
    const legacy = `v1.${Buffer.concat([iv, old.getAuthTag(), body]).toString('base64')}`;
    expect(sealer.open(legacy)).toBe('+911234567890');
  });

  it('refuses a truncated authentication tag', () => {
    const iv = Buffer.alloc(12, 1);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv, {
      authTagLength: 4,
    });
    const body = Buffer.concat([cipher.update(''), cipher.final()]);
    // A 4-byte tag: forgeable by trying 2^32 values, if accepted.
    const short = `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
    expect(() => createSealer(key).open(short)).toThrow();
  });
});
