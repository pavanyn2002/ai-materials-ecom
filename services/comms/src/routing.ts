// Event-to-template routing (design §4.1). The rules are code: a change is a reviewed deploy, and
// the routing_rules table and its admin API wait until rules need editing at runtime (ADR-0013).
import { appLink, type AppDomains, type KnownEvent } from '@platform/contracts';
import { handoffRoutes } from './routing-handoffs';
import { DEFAULT_EDITION, istDate, partOn, type Edition, type EditionPart } from '@platform/kernel';
import { pinned } from './template-settings';

export interface Route {
  templateKey: string;
  /** User or organisation ids, or `list:<name>` for a staff list. */
  recipients: string[];
  variables: Record<string, unknown>;
  /**
   * The link for a reader who works in another app: a member of an organisation of `orgKind`
   * opens `link` instead of the variables' own, where the part of the edition that has the page
   * is on. A vendor's team hires machines and buys for jobs in Pro, not on the customer site.
   */
  memberLink?: { orgKind: 'vendor'; part: EditionPart; link: string };
}

/**
 * A route's variables for one reader: its link is the route's `memberLink` when the reader is a
 * member of that kind of organisation and the edition has the page; otherwise as the route says.
 */
export function variablesFor(
  route: Route,
  orgKinds: readonly string[] | null | undefined,
  edition: Edition = DEFAULT_EDITION,
): Record<string, unknown> {
  const other = route.memberLink;
  if (!other || !orgKinds?.includes(other.orgKind) || !partOn(edition, other.part)) {
    return route.variables;
  }
  return { ...route.variables, link: other.link };
}

const money = (amountPaise: string) => ({ amountPaise, currency: 'INR' });
const PURPOSE_LABELS: Record<string, string> = {
  milestone: 'milestone',
  quick_job: 'job',
  // A project's paid site inspection (inspection-fees.md, TF-13).
  inspection: 'site inspection',
};
const purposeLabel = (data: { purpose: string; purposeRef: string }) =>
  `${PURPOSE_LABELS[data.purpose] ?? 'order'} ${data.purposeRef}`;
/** A project milestone as its receipt names it: its place and its schedule name (TP-10). */
const milestoneLabel = (data: { position: number; title: string }) =>
  data.title ? `Milestone ${data.position}: ${data.title}` : `Milestone ${data.position}`;

/** How a vendor's verification status reads in a message. */
const PARTY_STATUS_LABELS = {
  draft: 'application open for changes',
  in_review: 'in review',
  verified: 'verified',
  rejected: 'not approved',
  suspended: 'suspended',
} as const;

/** What a referral earned, in a message (growth.md §3). */
const REFERRAL_REWARDS = {
  customer: 'a coupon',
  trade: 'trade points',
  vendor: 'a materials coupon',
} as const;

const BOOKING_LABELS = {
  consult: 'video consultation',
  site_visit: 'site visit',
  quick_job: 'job',
  // An enquiry's visit to a partner's offering (adaptability.md §5.2).
  viewing: 'viewing',
} as const;

/** Booking events (docs/design/scheduling.md §5): the subject, and the vendor when one is booked. */
function bookingRoutes(
  domains: AppDomains,
  data: {
    bookingId: string;
    type: keyof typeof BOOKING_LABELS;
    subjectRef: string;
    vendorRef: string | null;
    startsAt: string;
    joinUrl: string | null;
  },
  templateKey: string,
  vendorTemplateKey = templateKey,
): Route[] {
  const variables = (audience: 'customer' | 'vendor') => ({
    bookingLabel: BOOKING_LABELS[data.type],
    startsAt: data.startsAt,
    joinUrl: data.joinUrl,
    link: appLink(domains, { kind: 'booking', bookingId: data.bookingId, audience }),
  });
  return [
    { templateKey, recipients: [data.subjectRef], variables: variables('customer') },
    ...(data.vendorRef
      ? [
          {
            templateKey: vendorTemplateKey,
            recipients: [data.vendorRef],
            variables: variables('vendor'),
          },
        ]
      : []),
  ];
}

/** A quick job's message to its customer, linking to the job (quick-jobs.md §6). */
function jobRoute(
  templateKey: string,
  customerId: string,
  domains: AppDomains,
  jobId: string,
  data: { startsAt?: string; autoReleaseAt?: string },
): Route {
  return {
    templateKey,
    recipients: [customerId],
    variables: {
      ...(data.startsAt ? { startsAt: data.startsAt } : {}),
      ...(data.autoReleaseAt ? { autoReleaseAt: data.autoReleaseAt } : {}),
      link: appLink(domains, { kind: 'job', jobId }),
    },
  };
}

/** A materials order's message to its customer, linking to the order (materials-orders.md §6). */
function customerOrder(
  templateKey: string,
  data: { orderId: string; customerId: string },
  domains: AppDomains,
  variables: Record<string, unknown> = {},
): Route {
  return {
    templateKey,
    recipients: [data.customerId],
    variables: {
      ...variables,
      link: appLink(domains, { kind: 'materials_order', orderId: data.orderId }),
    },
  };
}

/** A materials order's message to its seller, linking to Seller Hub's order page. */
function sellerOrder(
  templateKey: string,
  data: { orderId: string; sellerOrgId: string },
  domains: AppDomains,
): Route {
  return {
    templateKey,
    recipients: [data.sellerOrgId],
    variables: { link: appLink(domains, { kind: 'seller_order', orderId: data.orderId }) },
  };
}

/** A marketplace message to the customer, linking to their order (marketplace-orders.md §5). */
function checkoutRoute(
  templateKey: string,
  data: { checkoutId: string; customerId: string },
  domains: AppDomains,
  variables: Record<string, unknown> = {},
): Route {
  return {
    templateKey,
    recipients: [data.customerId],
    variables: {
      ...variables,
      link: appLink(domains, { kind: 'checkout', checkoutId: data.checkoutId }),
    },
    // A vendor's team buys for a job from Pro, which has the job's purchases.
    memberLink: {
      orgKind: 'vendor',
      part: 'link.siteBuying',
      link: appLink(domains, { kind: 'vendor_checkout', checkoutId: data.checkoutId }),
    },
  };
}

/** A marketplace message to the seller, linking to its part in Seller Hub. */
function sellerPart(
  templateKey: string,
  data: { orderId: string; sellerOrgId: string },
  domains: AppDomains,
  variables: Record<string, unknown> = {},
): Route {
  return {
    templateKey,
    recipients: [data.sellerOrgId],
    variables: {
      ...variables,
      link: appLink(domains, { kind: 'seller_marketplace_order', orderId: data.orderId }),
    },
  };
}

/**
 * The notifications an event asks for; none for events Communications does not route. `domains`
 * are this environment's app domains, for deep links (docs/design/messaging.md M7).
 */
export function routesFor(event: KnownEvent, domains: AppDomains): Route[] {
  switch (event.type) {
    case 'crm.lead.sla_breached.v1':
      return [
        {
          templateKey: 'crm.lead.sla_breached',
          recipients: ['list:presales'],
          variables: {
            dueAt: event.data.dueAt,
            link: appLink(domains, { kind: 'lead', leadId: event.data.leadId }),
          },
        },
      ];
    // Network (docs/design/pro-app.md §5): a vendor hears of every decision on its verification.
    case 'network.party.status_changed.v1':
      if (event.data.kind !== 'vendor') return [];
      return [
        {
          templateKey: 'network.status_changed',
          recipients: [event.data.orgId],
          variables: {
            statusLabel: PARTY_STATUS_LABELS[event.data.to],
            link: appLink(domains, { kind: 'verification' }),
          },
        },
      ];
    // Projects (docs/design/projects.md §5): vendors hear of invitations, customers of quotes,
    // and both parties of the contract.
    case 'projects.vendor.invited.v1':
      return [
        {
          templateKey: 'project.invited',
          recipients: [event.data.vendorOrgId],
          variables: {
            serviceCode: event.data.serviceCode,
            city: event.data.city,
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    // TP-19: a request the customer made themselves is acknowledged, with what happens next;
    // one staff started from a CRM lead tells the customer it was started for them, and how to
    // cancel it (projects.md §12 H5, FG-10 H9).
    case 'projects.project.requested.v2':
      if (event.data.by !== 'customer') {
        return [
          {
            templateKey: 'project.started_for_you',
            recipients: [event.data.customerId],
            variables: {
              link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
            },
          },
        ];
      }
      return [
        {
          templateKey: 'project.requested',
          recipients: [event.data.customerId],
          variables: {
            packagePath: event.data.path === 'package',
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
      ];
    // A quote reaches the customer; one replacing a version they had reads as revised (TP-19).
    // v1, still queued from before, knows only the version; v2 says whether the customer had one.
    case 'projects.quote.sent.v1':
    case 'projects.quote.sent.v2': {
      const revised =
        event.type === 'projects.quote.sent.v2' ? event.data.revised : event.data.version > 1;
      return [
        {
          templateKey: revised ? 'project.quote_revised' : 'project.quote_received',
          recipients: [event.data.customerId],
          variables: {
            // Straight to the comparison, where the new quote is read beside the others (TP-17).
            link: appLink(domains, { kind: 'project_quotes', projectId: event.data.projectId }),
          },
        },
      ];
    }
    // TP-19: a vendor whose quote lost hears so once; never who won or at what price.
    case 'projects.quote.not_selected.v1':
      return [
        {
          templateKey: 'project.quote_not_selected',
          recipients: [event.data.vendorOrgId],
          // The project itself answers 404 to a vendor not chosen once it is contracted.
          variables: { link: appLink(domains, { kind: 'vendor_home' }) },
        },
      ];
    case 'projects.quote.returned.v1':
      return [
        {
          templateKey: 'project.quote_returned',
          recipients: [event.data.vendorOrgId],
          variables: {
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    case 'projects.contract.generated.v1':
      return [
        {
          templateKey: 'project.contract_ready',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
        {
          templateKey: 'project.contract_ready',
          recipients: [event.data.vendorOrgId],
          variables: {
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    // The money steps (TP-10, milestones.md §7): both parties hear the contract is signed, the
    // customer that the next milestone may be paid in. A funded milestone tells the vendor the
    // work can start and gives the customer the receipt, naming the milestone (`hold.held`; the
    // milestone's own capture sends none, below).
    case 'projects.contract.signed.v1':
      return [
        {
          templateKey: 'project.contract_signed',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
        {
          templateKey: 'project.contract_signed_vendor',
          recipients: [event.data.vendorOrgId],
          variables: {
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    case 'projects.milestone.funded.v1':
      return [
        {
          templateKey: 'hold.held',
          recipients: [event.data.customerId],
          variables: {
            amount: money(event.data.amountPaise),
            purposeLabel: milestoneLabel(event.data),
          },
        },
        {
          templateKey: 'project.milestone_funded',
          recipients: [event.data.vendorOrgId],
          variables: {
            position: event.data.position,
            title: event.data.title,
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    // A question on a quote line goes to the quote's vendor, an answer to the customer
    // (docs/design/quote-comparison.md §5). The message itself never travels.
    case 'projects.quote_question.posted.v1': {
      const { projectId, customerId, vendorOrgId, authorKind } = event.data;
      return authorKind === 'customer'
        ? [
            {
              templateKey: 'project.quote_question',
              recipients: [vendorOrgId],
              variables: { link: appLink(domains, { kind: 'vendor_quote_questions', projectId }) },
            },
          ]
        : [
            {
              templateKey: 'project.quote_answer',
              recipients: [customerId],
              variables: { link: appLink(domains, { kind: 'project_quotes', projectId }) },
            },
          ];
    }
    // An approved inspection report (docs/design/inspection-reports.md §5): the customer opens it.
    case 'projects.inspection_report.approved.v1':
      return [
        {
          templateKey: 'project.inspection_report_ready',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
      ];
    // The project home (docs/design/project-home.md §5): the customer approves a completed
    // milestone or raises an issue, and reviews a proposed change.
    case 'projects.milestone.completed.v1':
    case 'projects.milestone.completed.v2':
      return [
        {
          templateKey: 'project.milestone_completed',
          recipients: [event.data.customerId],
          variables: {
            autoReleaseAt: event.data.autoReleaseAt,
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
      ];
    case 'projects.change.proposed.v1':
      return [
        {
          templateKey: 'project.change_proposed',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
      ];
    // Customer-requested revisions (TP-08): the vendor hears of a request once it reaches them
    // (at once, or when Ops forward it), and of one withdrawn after it did; the customer hears
    // when Ops decline one (the answer itself arrives as the new quote or the change). A change
    // the customer rejects reaches the vendor. The customer's message and notes never travel.
    case 'projects.revision.requested.v1':
      return event.data.triage
        ? []
        : [
            {
              templateKey: 'project.revision_requested',
              recipients: [event.data.vendorOrgId],
              variables: {
                postContract: event.data.phase === 'post_contract',
                link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
              },
            },
          ];
    case 'projects.revision.decided.v1': {
      const { projectId, customerId, vendorOrgId, phase, outcome, forwarded } = event.data;
      const postContract = phase === 'post_contract';
      if (outcome === 'forwarded') {
        return [
          {
            templateKey: 'project.revision_requested',
            recipients: [vendorOrgId],
            variables: {
              postContract,
              link: appLink(domains, { kind: 'vendor_project', projectId }),
            },
          },
        ];
      }
      if (outcome === 'declined_by_ops') {
        return [
          {
            templateKey: 'project.revision_declined',
            recipients: [customerId],
            variables: { postContract, link: appLink(domains, { kind: 'project', projectId }) },
          },
        ];
      }
      if (outcome === 'withdrawn' && forwarded) {
        return [
          {
            templateKey: 'project.revision_withdrawn',
            recipients: [vendorOrgId],
            variables: {
              postContract,
              link: appLink(domains, { kind: 'vendor_project', projectId }),
            },
          },
        ];
      }
      return [];
    }
    case 'projects.change.decided.v1':
      return event.data.outcome === 'rejected'
        ? [
            {
              templateKey: 'project.change_rejected',
              recipients: [event.data.vendorOrgId],
              variables: {
                link: appLink(domains, {
                  kind: 'vendor_project',
                  projectId: event.data.projectId,
                }),
              },
            },
          ]
        : [];
    // A project's lifecycle (TP-09): completion asks the customer to review and the vendor to
    // rate, and the customer is reminded once; a cancellation reaches the side that did not
    // cancel; an issue reaches the vendor and Support, its decision both parties. The cancel's
    // reason, the issue's text and Ops' note never travel.
    case 'projects.project.completed.v1':
      return [
        {
          templateKey: 'project.completed',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project_review', projectId: event.data.projectId }),
          },
        },
        {
          templateKey: 'project.completed_vendor',
          recipients: [event.data.vendorOrgId],
          variables: {
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
      ];
    case 'projects.review.reminder.v1':
      return [
        {
          templateKey: 'project.review_reminder',
          recipients: [event.data.customerId],
          variables: {
            link: appLink(domains, { kind: 'project_review', projectId: event.data.projectId }),
          },
        },
      ];
    // A contracted project's forecast slipped (delay-terms.md D7, FN TP-01): the customer, the
    // business and Support, with the dates only.
    case 'projects.schedule.slipped.v1': {
      const { projectId, customerId, vendorOrgId, slipDays, forecastFinish, baselineFinish } =
        event.data;
      const dates = { slipDays, forecastFinish, baselineFinish, agreedOn: event.data.agreedOn };
      return [
        {
          templateKey: 'project.schedule_slipped',
          recipients: [customerId],
          variables: { ...dates, link: appLink(domains, { kind: 'project', projectId }) },
        },
        {
          templateKey: 'project.schedule_slipped_vendor',
          recipients: [vendorOrgId],
          variables: { ...dates, link: appLink(domains, { kind: 'vendor_project', projectId }) },
        },
        {
          templateKey: 'project.schedule_slipped_staff',
          recipients: ['list:support'],
          variables: { ...dates, link: appLink(domains, { kind: 'staff_project', projectId }) },
        },
      ];
    }
    // A site incident or near miss at or above the business's threshold (site-safety.md S7,
    // FG-25): the business's owners, with the day and whether it was a near miss or fatal only.
    case 'projects.safety.incident_reported.v1': {
      const { projectId, vendorOrgId, kind, severity, occurredAt } = event.data;
      return [
        {
          templateKey: 'project.safety_incident_vendor',
          recipients: [vendorOrgId],
          variables: {
            nearMiss: kind === 'near_miss',
            fatal: severity === 'fatal',
            occurredOn: istDate(new Date(occurredAt)),
            link: appLink(domains, { kind: 'vendor_project', projectId }),
          },
        },
      ];
    }
    // A building permit's reminder (permits.md PM6, TX-02): the business always, the customer
    // when they file it themselves. The permit's name and date travel; nothing else.
    case 'projects.permit.reminder.v1': {
      const { projectId, vendorOrgId, customerId, kind, name, on, daysLeft } = event.data;
      const variables = { permitName: name, on, daysLeft, expiry: kind === 'expiry' };
      return [
        {
          templateKey: 'project.permit_reminder_vendor',
          recipients: [vendorOrgId],
          variables: {
            ...variables,
            link: appLink(domains, { kind: 'vendor_project', projectId }),
          },
        },
        ...(customerId
          ? [
              {
                templateKey: 'project.permit_reminder',
                recipients: [customerId],
                variables: { ...variables, link: appLink(domains, { kind: 'project', projectId }) },
              },
            ]
          : []),
      ];
    }
    case 'projects.project.cancelled.v1': {
      const { projectId, customerId, vendorOrgId, by, refunding } = event.data;
      return [
        ...(by === 'staff'
          ? [
              {
                templateKey: 'project.cancelled',
                recipients: [customerId],
                variables: { refunding, link: appLink(domains, { kind: 'project', projectId }) },
              },
            ]
          : []),
        ...(vendorOrgId
          ? [
              {
                templateKey: 'project.cancelled_vendor',
                recipients: [vendorOrgId],
                variables: { link: appLink(domains, { kind: 'vendor_project', projectId }) },
              },
            ]
          : []),
      ];
    }
    case 'projects.milestone.issue_raised.v1':
      return [
        {
          templateKey: 'project.issue_raised',
          recipients: [event.data.vendorOrgId],
          variables: {
            link: appLink(domains, { kind: 'vendor_project', projectId: event.data.projectId }),
          },
        },
        {
          templateKey: 'project.issue_raised_staff',
          recipients: ['list:support'],
          variables: {
            link: appLink(domains, { kind: 'staff_project', projectId: event.data.projectId }),
          },
        },
      ];
    case 'projects.milestone.issue_resolved.v1': {
      const { projectId, outcome } = event.data;
      const decided = { fullRelease: outcome === 'released', fullRefund: outcome === 'refunded' };
      return [
        {
          templateKey: 'project.issue_resolved',
          recipients: [event.data.customerId],
          variables: { ...decided, link: appLink(domains, { kind: 'project', projectId }) },
        },
        {
          templateKey: 'project.issue_resolved_vendor',
          recipients: [event.data.vendorOrgId],
          variables: { ...decided, link: appLink(domains, { kind: 'vendor_project', projectId }) },
        },
      ];
    }
    // Construction updates reach the customer once a day (R1 plan §5.8, project-home.md H4).
    case 'projects.digest.ready.v1':
      return [
        {
          templateKey: 'project.daily_digest',
          recipients: [event.data.customerId],
          variables: {
            updateCount: event.data.updateCount,
            progressPct: event.data.progressPct,
            link: appLink(domains, { kind: 'project', projectId: event.data.projectId }),
          },
        },
      ];
    // Quick jobs (docs/design/quick-jobs.md §6): the customer hears the booking, who is coming,
    // the work to approve, the review prompt and a cancellation; the vendor its assignment.
    case 'projects.quick_job.booked.v1':
      return [jobRoute('job.booked', event.data.customerId, domains, event.data.jobId, event.data)];
    // An installation's goods arrived: the customer chooses a time (installation.md §5).
    case 'projects.quick_job.schedulable.v1':
      return [
        jobRoute(
          'job.installation_schedulable',
          event.data.customerId,
          domains,
          event.data.jobId,
          {},
        ),
      ];
    case 'projects.quick_job.assigned.v1':
      return [
        {
          templateKey: 'job.assigned',
          recipients: [event.data.vendorOrgId],
          variables: {
            startsAt: event.data.startsAt,
            link: appLink(domains, { kind: 'vendor_job', jobId: event.data.jobId }),
          },
        },
      ];
    case 'projects.quick_job.unassigned.v1':
      return [
        {
          templateKey: 'job.cancelled_vendor',
          recipients: [event.data.vendorOrgId],
          variables: {
            startsAt: event.data.startsAt,
            link: appLink(domains, { kind: 'vendor_jobs' }),
          },
        },
      ];
    case 'projects.quick_job.accepted.v1':
      return [
        jobRoute('job.accepted', event.data.customerId, domains, event.data.jobId, event.data),
      ];
    case 'projects.quick_job.completed.v1':
      return [
        jobRoute('job.completed', event.data.customerId, domains, event.data.jobId, {
          autoReleaseAt: event.data.autoReleaseAt,
        }),
      ];
    // TP-09: the vendor hears the customer raised an issue (Ops' queue shows it already).
    case 'projects.quick_job.issue_raised.v1':
      return [
        {
          templateKey: 'job.issue_raised',
          recipients: [event.data.vendorOrgId],
          variables: { link: appLink(domains, { kind: 'vendor_job', jobId: event.data.jobId }) },
        },
      ];
    // Support desk (docs/design/support.md §5): the customer's acknowledgement, replies and the
    // resolution with a link to rate it; Support hears of a missed deadline.
    case 'support.ticket.opened.v1':
      return [
        {
          templateKey: 'support.ticket.opened',
          recipients: [event.data.customerId],
          variables: {
            reference: event.data.ticketId,
            grievance: event.data.kind === 'grievance',
            link: appLink(domains, {
              kind: 'support_ticket',
              ticketId: event.data.ticketId,
              audience: 'customer',
            }),
            // The redress window the ticket enforces, not Comms' copy of the settings (S3).
            ...pinned('support.deadlines.grievance.resolve_days', event.data.grievanceResolveDays),
          },
        },
      ];
    case 'support.ticket.replied.v1':
    case 'support.ticket.resolved.v1':
      return [
        {
          templateKey:
            event.type === 'support.ticket.replied.v1'
              ? 'support.ticket.replied'
              : 'support.ticket.resolved',
          recipients: [event.data.customerId],
          variables: {
            reference: event.data.ticketId,
            link: appLink(domains, {
              kind: 'support_ticket',
              ticketId: event.data.ticketId,
              audience: 'customer',
            }),
            ...(event.type === 'support.ticket.resolved.v1'
              ? pinned('support.tickets.reopen_days', event.data.reopenDays)
              : {}),
          },
        },
      ];
    case 'support.ticket.sla_breached.v1':
      return [
        {
          templateKey: 'support.ticket.sla_breached',
          recipients: ['list:support'],
          variables: {
            reference: event.data.ticketId,
            deadline: event.data.deadline,
            dueAt: event.data.dueAt,
            link: appLink(domains, {
              kind: 'support_ticket',
              ticketId: event.data.ticketId,
              audience: 'staff',
            }),
          },
        },
      ];
    case 'projects.quick_job.released.v1':
      return [
        {
          templateKey: 'job.review',
          recipients: [event.data.customerId],
          variables: { link: appLink(domains, { kind: 'job_review', jobId: event.data.jobId }) },
        },
      ];
    case 'projects.quick_job.cancelled.v1':
      return [
        // An AMC plan's visit: the plan's own message tells the customer once (amc-plans.md §6).
        ...(event.data.amcSubscriptionId
          ? []
          : [
              // An installation cancelled before it had a time (installation.md §5).
              event.data.startsAt
                ? jobRoute('job.cancelled', event.data.customerId, domains, event.data.jobId, {
                    startsAt: event.data.startsAt,
                  })
                : jobRoute(
                    'job.installation_cancelled',
                    event.data.customerId,
                    domains,
                    event.data.jobId,
                    {},
                  ),
            ]),
        ...(event.data.vendorOrgId
          ? [
              {
                templateKey: 'job.cancelled_vendor',
                recipients: [event.data.vendorOrgId],
                variables: {
                  startsAt: event.data.startsAt,
                  link: appLink(domains, { kind: 'vendor_jobs' }),
                },
              },
            ]
          : []),
      ];
    // Materials orders (docs/design/materials-orders.md §6): the seller hears of a paid order,
    // a claim and its payout; the customer of each step; Finance of a claim refund to make.
    case 'commerce.materials_order.paid.v1':
    case 'commerce.materials_order.paid.v2':
      return [sellerOrder('materials.order_received', event.data, domains)];
    case 'commerce.materials_order.confirmed.v1':
      return [
        customerOrder('materials.order_confirmed', event.data, domains, {
          promisedDate: event.data.promisedDate,
        }),
      ];
    case 'commerce.materials_order.dispatched.v1':
      return [customerOrder('materials.order_dispatched', event.data, domains)];
    case 'commerce.materials_order.delivered.v1':
      return [
        customerOrder('materials.order_delivered', event.data, domains, {
          claimBy: event.data.claimBy,
        }),
      ];
    case 'commerce.materials_order.claim_raised.v1':
      return [sellerOrder('materials.claim_raised', event.data, domains)];
    case 'commerce.materials_order.claim_resolved.v1':
      return [
        customerOrder('materials.claim_resolved', event.data, domains),
        sellerOrder('materials.claim_resolved', event.data, domains),
        ...(event.data.outcome === 'refund'
          ? [
              {
                templateKey: 'materials.claim_refund_due',
                recipients: ['list:finance'],
                variables: {
                  // Finance work the refund in Ops; the customer's page is not theirs to open.
                  link: appLink(domains, {
                    kind: 'staff_materials_order',
                    orderId: event.data.orderId,
                  }),
                },
              },
            ]
          : []),
      ];
    case 'commerce.materials_order.released.v1':
      return [sellerOrder('materials.order_released', event.data, domains)];
    case 'commerce.materials_order.cancelled.v1':
      return [
        customerOrder('materials.order_cancelled', event.data, domains),
        ...(event.data.sellerOrgId
          ? [
              sellerOrder(
                'materials.order_cancelled',
                { orderId: event.data.orderId, sellerOrgId: event.data.sellerOrgId },
                domains,
              ),
            ]
          : []),
      ];
    // Marketplace orders (docs/design/marketplace-orders.md §5): the customer hears of their
    // checkout and each seller's part, with refunds and their dates; the seller of its part; and
    // Finance of a claim refund to make.
    case 'commerce.checkout.paid.v1':
    case 'commerce.checkout.paid.v2':
      return [
        checkoutRoute('marketplace.order_placed', event.data, domains, {
          // What the customer paid, after any promotion (promotions.md §2).
          amount: money(event.data.payPaise ?? event.data.totalPaise),
        }),
      ];
    case 'commerce.seller_order.paid.v1':
      return [
        sellerPart('marketplace.order_received', event.data, domains, {
          acceptBy: event.data.acceptBy,
        }),
      ];
    case 'commerce.seller_order.accepted.v1':
      return [
        checkoutRoute('marketplace.order_accepted', event.data, domains, {
          promisedDate: event.data.promisedDate,
        }),
      ];
    case 'commerce.seller_order.dispatched.v1':
      return [checkoutRoute('marketplace.order_dispatched', event.data, domains)];
    case 'commerce.seller_order.delivered.v1':
      return [
        checkoutRoute('marketplace.order_delivered', event.data, domains, {
          claimBy: event.data.claimBy,
          returnBy: event.data.returnBy,
        }),
      ];
    case 'commerce.seller_order.cancelled.v1':
      return [
        checkoutRoute('marketplace.order_cancelled', event.data, domains),
        ...(event.data.by === 'seller'
          ? []
          : [sellerPart('marketplace.order_cancelled_seller', event.data, domains)]),
      ];
    case 'commerce.seller_order.refund_started.v1':
      return [
        checkoutRoute('marketplace.refund_started', event.data, domains, {
          amount: money(event.data.amountPaise),
          expectedBy: event.data.expectedBy,
        }),
      ];
    // samples.md S6: the sample fee is on its way back to source.
    case 'commerce.sample.refund_started.v1':
      return [
        checkoutRoute('marketplace.sample_refund_started', event.data, domains, {
          amount: money(event.data.amountPaise),
          expectedBy: event.data.expectedBy,
        }),
      ];
    // RFQs (docs/design/rfqs.md §5): the buyer hears of each bid.
    case 'commerce.rfq.bid_submitted.v1':
      return [
        {
          templateKey: 'marketplace.rfq_bid',
          recipients: [event.data.customerId],
          variables: { link: appLink(domains, { kind: 'rfq', rfqId: event.data.rfqId }) },
        },
      ];
    // Trade buying extras (docs/design/trade-extras.md §6): the buyer's code for the counter (E4)
    // and a scheduled reorder priced again on its day (E3).
    case 'commerce.seller_order.ready_for_pickup.v1':
      return [
        checkoutRoute('marketplace.ready_for_pickup', event.data, domains, {
          code: event.data.code,
        }),
      ];
    case 'commerce.reorder.due.v1':
      return [
        {
          templateKey: 'marketplace.reorder_due',
          recipients: [event.data.customerId],
          variables: {
            amount: money(event.data.pricedPaise),
            link: appLink(domains, { kind: 'reorder', reorderId: event.data.reorderId }),
          },
        },
      ];
    // A business's BOQ rows overdue, at risk or without a lead time (need-by.md N4, TD-23): its
    // owners hear once per alert raised; its purchasers see them on the schedule.
    case 'commerce.boq.schedule_alerted.v1':
      return [
        {
          templateKey: 'marketplace.boq_schedule_alert',
          recipients: [event.data.buyerOrgId],
          variables: {
            overdue: event.data.overdue,
            atRisk: event.data.atRisk,
            leadTimeUnknown: event.data.leadTimeUnknown,
            link: appLink(domains, {
              kind: 'boq_schedule',
              boqId: event.data.boqId,
              orgId: event.data.buyerOrgId,
            }),
          },
        },
      ];
    // A business's GSTR-2B lacks documents its books hold (gstr2b-reconciliation.md G-N1, FG-29):
    // its owners hear once per import, the count only.
    case 'commerce.itc_reconciliation.at_risk.v1':
      return [
        {
          templateKey: 'commerce.gstr2b_at_risk',
          recipients: [event.data.orgId],
          variables: {
            count: event.data.count,
            period: event.data.period,
            link: appLink(domains, {
              kind: 'gstr2b_period',
              orgId: event.data.orgId,
              period: event.data.period,
            }),
          },
        },
      ];
    // Supplier fulfilment (supplier-fulfilment.md F6, F7, TD-09): the buyer hears of a delay with
    // the date now expected, of a delivery attempt that failed, and of an extra charge to decide.
    case 'commerce.seller_order.trouble_raised.v1':
      return [
        event.data.kind === 'supplier_delay' && event.data.expectedDate
          ? checkoutRoute('marketplace.order_delayed', event.data, domains, {
              expectedDate: event.data.expectedDate,
            })
          : checkoutRoute('marketplace.delivery_attempt_failed', event.data, domains),
      ];
    case 'commerce.seller_order.extra_proposed.v1':
      return [
        checkoutRoute('marketplace.order_extra_proposed', event.data, domains, {
          amount: money(event.data.amountPaise),
        }),
      ];
    // What a business owes its supplier on credit (supplier-credit.md D13, TD-17): a reminder per
    // entry and offset to the business's people, saying who to pay: the supplier, directly.
    // An MSME supplier's order (msme-payments.md MP4, FG-03) says the Act's day and the tax at stake.
    case 'commerce.supplier_credit.reminder.v1':
      return [
        {
          templateKey: event.data.msme
            ? event.data.overdue
              ? 'marketplace.supplier_credit_msme_overdue'
              : 'marketplace.supplier_credit_msme_due'
            : event.data.overdue
              ? 'marketplace.supplier_credit_overdue'
              : 'marketplace.supplier_credit_due',
          recipients: [event.data.buyerOrgId],
          variables: {
            amount: money(event.data.owedPaise),
            supplier: event.data.supplierName,
            dueOn: event.data.dueOn,
            link: appLink(domains, { kind: 'supplier_credit', orgId: event.data.buyerOrgId }),
          },
        },
      ];
    // A referral rewarded (growth.md §5, notification-preferences.md §6): both parties of a
    // customer or trade referral are rewarded; of a vendor referral, only the referrer.
    case 'growth.referral.rewarded.v1':
      return [
        {
          templateKey: 'growth.referral_rewarded',
          recipients:
            event.data.kind === 'vendor'
              ? [event.data.referrerRef]
              : [event.data.referrerRef, event.data.referredRef],
          variables: {
            reward: REFERRAL_REWARDS[event.data.kind],
            link: appLink(domains, { kind: 'referral', audience: event.data.kind }),
          },
        },
      ];
    case 'commerce.seller_order.return_requested.v1':
      return [sellerPart('marketplace.return_requested', event.data, domains)];
    case 'commerce.seller_order.claim_raised.v1':
      return [sellerPart('marketplace.claim_raised', event.data, domains)];
    case 'commerce.seller_order.claim_resolved.v1':
      return [
        checkoutRoute('marketplace.claim_resolved', event.data, domains),
        sellerPart('marketplace.claim_resolved', event.data, domains),
        ...(event.data.outcome === 'refund'
          ? [
              {
                templateKey: 'marketplace.claim_refund_due',
                recipients: ['list:finance'],
                variables: {
                  // Finance work the refund on the seller's part of the order, in Ops.
                  link: appLink(domains, {
                    kind: 'staff_marketplace_order',
                    orderId: event.data.orderId,
                  }),
                },
              },
            ]
          : []),
      ];
    case 'commerce.seller_order.released.v1':
      return [sellerPart('marketplace.order_released', event.data, domains)];
    // A seller's offer ran low on stock (docs/design/offers.md §5): once per crossing.
    case 'commerce.offer.low_stock.v1':
      return [
        {
          templateKey: 'commerce.offer_low_stock',
          recipients: [event.data.sellerOrgId],
          variables: {
            link: appLink(domains, { kind: 'seller_offer', offerId: event.data.offerId }),
          },
        },
      ];
    // A project thread's message, to the participants who did not write it (H5).
    case 'comms.thread.message_posted.v1': {
      const { projectId, notifyCustomerId, notifyVendorOrgId } = event.data;
      return [
        ...(notifyCustomerId
          ? [
              {
                templateKey: 'project.message',
                recipients: [notifyCustomerId],
                variables: { link: appLink(domains, { kind: 'project', projectId }) },
              },
            ]
          : []),
        ...(notifyVendorOrgId
          ? [
              {
                templateKey: 'project.message',
                recipients: [notifyVendorOrgId],
                variables: { link: appLink(domains, { kind: 'vendor_project', projectId }) },
              },
            ]
          : []),
      ];
    }
    // A quick job's own events say what happened to its booking (quick-jobs.md §6): a vendor
    // declining is not a cancellation for the customer. Only the reminders come from Scheduling.
    case 'scheduling.booking.confirmed.v1':
      if (event.data.type === 'quick_job') return [];
      return bookingRoutes(domains, event.data, 'booking.confirmed', 'booking.assigned');
    case 'scheduling.booking.rescheduled.v1':
      if (event.data.type === 'quick_job') return [];
      return bookingRoutes(domains, event.data, 'booking.rescheduled');
    case 'scheduling.booking.cancelled.v1':
      if (event.data.type === 'quick_job') return [];
      return bookingRoutes(domains, event.data, 'booking.cancelled');
    case 'scheduling.booking.reminder.v1':
      // A quick job's booking may sit with a vendor Ops have not confirmed yet (Q2): vendors
      // see their confirmed jobs in Pro, so only the customer is reminded.
      if (event.data.type === 'quick_job') {
        return bookingRoutes(domains, { ...event.data, vendorRef: null }, 'booking.reminder');
      }
      return bookingRoutes(domains, event.data, 'booking.reminder');
    case 'payments.payment.captured.v1':
      // A project milestone's receipt comes with `projects.milestone.funded.v1`, which names it
      // (TP-10); Payments knows only its id. A capture no milestone takes waits for Finance (§7a).
      if (event.data.purpose === 'milestone') return [];
      return [
        {
          templateKey: 'hold.held',
          recipients: [event.data.customerRef],
          variables: {
            amount: money(event.data.amountPaise),
            purposeLabel: purposeLabel(event.data),
          },
        },
      ];
    case 'payments.hold.released.v1':
      // An inspection fee released is {Brand}'s own earning, not money paid to a vendor: the
      // customer's tax invoice from {Brand} is the word on it (inspection-fees.md §4).
      if (event.data.purpose === 'inspection') return [];
      return [
        {
          templateKey: 'hold.released',
          recipients: [event.data.customerRef],
          variables: {
            amount: money(event.data.releasedPaise),
            purposeLabel: purposeLabel(event.data),
          },
        },
      ];
    case 'payments.hold.refunded.v1':
      return [
        {
          templateKey: 'hold.refunded',
          recipients: [event.data.customerRef],
          variables: {
            amount: money(event.data.amountPaise),
            purposeLabel: purposeLabel(event.data),
          },
        },
      ];
    case 'payments.payout.settled.v1':
      return [
        {
          templateKey: 'payout.settled',
          recipients: [event.data.payeeRef],
          variables: { amount: money(event.data.amountPaise) },
        },
      ];
    case 'payments.payout.failed.v1':
      return [
        {
          templateKey: 'payout.failed',
          recipients: [event.data.payeeRef],
          variables: { amount: money(event.data.amountPaise) },
        },
      ];
    case 'payments.reconciliation.break_found.v1':
      return [
        {
          templateKey: 'reconciliation.break_found',
          recipients: ['list:finance'],
          variables: {
            runDate: event.occurredAt,
            kind: event.data.kind,
            amount: money(event.data.amountPaise),
          },
        },
      ];
    // A year's statutory settings due from 1 April (configuration.md §10 S5).
    case 'config.rules.due.v1':
      return [
        {
          templateKey: 'settings.rules_due',
          recipients: ['list:finance'],
          variables: {
            financialYear: event.data.financialYear,
            startsAt: event.data.startsAt,
            keys: event.data.keys.join(', '),
            count: event.data.keys.length,
          },
        },
      ];
    // The warranty wallet (docs/design/warranties.md §6): registered, and the reminder (Q8).
    // AMC plans (docs/design/amc-plans.md §6): a visit to give a time, the renewal, the cancellation.
    case 'aftersales.amc.visit_due.v1':
    case 'aftersales.amc.renewal_due.v1':
    case 'aftersales.amc.cancelled.v1':
    case 'aftersales.amc.ended.v1': {
      const link = appLink(domains, {
        kind: 'amc_plan',
        subscriptionId: event.data.subscriptionId,
      });
      const variables =
        event.type === 'aftersales.amc.visit_due.v1'
          ? { planName: event.data.planName, visitNo: event.data.visitNo, dueOn: event.data.dueOn }
          : event.type === 'aftersales.amc.renewal_due.v1'
            ? { planName: event.data.planName, endsOn: event.data.endsOn }
            : {
                planName: event.data.planName,
                visitsRefunded: event.data.visitsRefunded,
                refund: { amountPaise: event.data.refundPaise, currency: 'INR' },
              };
      return [
        {
          templateKey: event.type.replace(/\.v1$/, ''),
          recipients: [event.data.customerId],
          variables: { ...variables, link },
        },
      ];
    }
    case 'aftersales.warranty.registered.v1':
    case 'aftersales.warranty.expiring.v1':
      return [
        {
          templateKey:
            event.type === 'aftersales.warranty.registered.v1'
              ? 'aftersales.warranty.registered'
              : 'aftersales.warranty.expiring',
          recipients: [event.data.customerId],
          variables: {
            title: event.data.title,
            endsOn: event.data.endsOn,
            link: appLink(domains, { kind: 'warranty', warrantyId: event.data.warrantyId }),
          },
        },
      ];
    // Service requests and claims (docs/design/warranties.md §6, R2-41).
    case 'aftersales.request.opened.v1':
      return [
        {
          templateKey: 'aftersales.request.opened',
          recipients: [event.data.partyOrgId],
          variables: {
            title: event.data.title,
            respondBy: event.data.respondBy,
            link: appLink(domains, {
              kind: 'service_request',
              requestId: event.data.requestId,
              audience: event.data.route,
            }),
          },
        },
      ];
    case 'aftersales.request.done.v1':
      return [
        {
          templateKey: 'aftersales.request.done',
          recipients: [event.data.customerId],
          variables: {
            title: event.data.title,
            link: appLink(domains, {
              kind: 'service_request',
              requestId: event.data.requestId,
              audience: 'customer',
            }),
          },
        },
      ];
    case 'aftersales.request.sla_breached.v1':
      return [
        {
          templateKey: 'aftersales.request.sla_breached',
          recipients: ['list:support'],
          variables: {
            reference: event.data.requestId,
            deadline: event.data.deadline,
            dueAt: event.data.dueAt,
            link: appLink(domains, {
              kind: 'service_request',
              requestId: event.data.requestId,
              audience: 'staff',
            }),
          },
        },
      ];
    // Every handoff told to whoever it waits for (handoff-notifications.md, FG-10).
    default:
      return handoffRoutes(event, domains);
  }
}
