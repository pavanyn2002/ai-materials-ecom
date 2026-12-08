// Handoff routing (docs/design/handoff-notifications.md, FG-10): rentals, design, wage runs,
// purchase approvals, invoice findings, store pickups, disputed handovers, snags and returned
// payments, each told to the party it now waits for. Kept apart from routing.ts so each file stays
// readable; routesFor falls through to here for every event it does not route itself.
import { appLink, type AppDomains, type KnownEvent } from '@platform/contracts';
import type { Route } from './routing';

const money = (amountPaise: string) => ({ amountPaise, currency: 'INR' });

/** What a payment was for, as hold messages say it (routing.ts `purposeLabel`). */
const PURPOSES: Record<string, string> = {
  milestone: 'milestone',
  quick_job: 'job',
  inspection: 'site inspection',
  design_fee: 'design fee',
};

type Of<T extends KnownEvent['type']> = Extract<KnownEvent, { type: T }>;

function rentalRoutes(event: Of<'rentals.booking.moved.v1'>, domains: AppDomains): Route[] {
  const d = event.data;
  const to = (
    who: 'renter' | 'owner',
    templateKey: string,
    extra: Record<string, unknown> = {},
  ): Route => ({
    templateKey,
    recipients: [who === 'renter' ? d.renterId : d.ownerOrgId],
    variables: {
      ...extra,
      link: appLink(domains, { kind: 'rental_booking', bookingId: d.bookingId, audience: who }),
    },
    // A vendor's team hires from Pro, where the hire's page is.
    ...(who === 'renter'
      ? {
          memberLink: {
            orgKind: 'vendor' as const,
            part: 'link.machineHireFromPro' as const,
            link: appLink(domains, {
              kind: 'rental_booking',
              bookingId: d.bookingId,
              audience: 'vendor_renter',
            }),
          },
        }
      : {}),
  });
  switch (d.to) {
    case 'requested':
      return d.from === null ? [to('owner', 'rental.booking_requested')] : [];
    case 'awaiting_deposit':
      return [to('renter', 'rental.deposit_due')];
    case 'confirmed':
      return [to('renter', 'rental.booking_confirmed')];
    case 'declined':
      return [to('renter', 'rental.booking_declined')];
    case 'cancelled':
      return d.cancelledBy === 'renter'
        ? [to('owner', 'rental.booking_cancelled_owner')]
        : [to('renter', 'rental.booking_cancelled')];
    case 'expired':
      return [to('renter', 'rental.booking_expired')];
    // A return with no claim settles at once, and the settlement tells the renter.
    case 'returned':
      return d.claimPaise === null
        ? []
        : [to('renter', 'rental.claim_raised', { amount: money(d.claimPaise) })];
    case 'disputed':
      return [to('owner', 'rental.claim_disputed')];
    case 'settled':
      return [
        to('renter', 'rental.deposit_settled', { amount: money(d.refundedPaise) }),
        ...(d.from === 'disputed'
          ? [to('owner', 'rental.dispute_decided', { amount: money(d.retainedPaise) })]
          : []),
      ];
    // The machine going out: both sides are there.
    default:
      return [];
  }
}

function designRoutes(
  event: Of<'design.engagement.moved.v1'> | Of<'design.version.moved.v1'>,
  domains: AppDomains,
): Route[] {
  const d = event.data;
  const to = (who: 'customer' | 'designer', templateKey: string): Route => ({
    templateKey,
    recipients: [who === 'customer' ? d.customerId : d.designerOrgId],
    variables: {
      link: appLink(domains, {
        kind: 'design_engagement',
        engagementId: d.engagementId,
        audience: who,
      }),
    },
  });
  if (event.type === 'design.version.moved.v1') {
    const v = event.data;
    if (v.to === 'submitted') return [to('customer', 'design.version_submitted')];
    if (v.to === 'approved') return [to('designer', 'design.version_approved')];
    return [to('designer', 'design.version_changes_requested')];
  }
  const e = event.data;
  switch (e.to) {
    case 'requested':
      return [to('designer', 'design.engagement_requested')];
    case 'proposed':
      return [to('customer', 'design.proposal_received')];
    case 'active':
      return [to('designer', 'design.proposal_accepted')];
    case 'declined':
      return [to('customer', 'design.engagement_declined')];
    case 'cancelled':
      return e.by === 'customer'
        ? [to('designer', 'design.engagement_cancelled')]
        : [to('customer', 'design.engagement_stopped')];
    case 'completed':
      return [to('designer', 'design.engagement_completed')];
  }
}

function snagRoutes(event: Of<'projects.snag.moved.v1'>, domains: AppDomains): Route[] {
  const d = event.data;
  const vendor = (templateKey: string): Route => ({
    templateKey,
    recipients: [d.vendorOrgId],
    variables: { link: appLink(domains, { kind: 'vendor_snags', projectId: d.projectId }) },
  });
  if (d.to === 'open') {
    return [vendor(d.from === null ? 'project.snag_raised' : 'project.snag_reopened')];
  }
  if (d.to === 'fixed') {
    return [
      {
        templateKey: 'project.snag_fixed',
        recipients: [d.customerId],
        variables: { link: appLink(domains, { kind: 'project', projectId: d.projectId }) },
      },
    ];
  }
  // Closed by the customer or accepted as it is; a withdrawn snag asks nothing of the vendor.
  return d.to === 'withdrawn' ? [] : [vendor('project.snag_closed')];
}

/** The handoff routes of an event, or none for an event no handoff names. */
export function handoffRoutes(event: KnownEvent, domains: AppDomains): Route[] {
  switch (event.type) {
    case 'rentals.booking.moved.v1':
      return rentalRoutes(event, domains);
    case 'design.engagement.moved.v1':
    case 'design.version.moved.v1':
      return designRoutes(event, domains);
    case 'labour.wage_run.created.v1':
      return [
        {
          templateKey: 'labour.wage_run_waiting',
          recipients: [event.data.orgId],
          variables: {
            from: event.data.from,
            to: event.data.to,
            lines: event.data.lines,
            amount: money(event.data.netPaise),
            link: appLink(domains, { kind: 'wage_run', runId: event.data.runId }),
          },
        },
      ];
    case 'commerce.purchase_approval.requested.v1':
    case 'commerce.purchase_approval.decided.v1': {
      const link = appLink(domains, {
        kind: 'purchase_approval',
        approvalId: event.data.approvalId,
        orgId: event.data.buyerOrgId,
      });
      if (event.type === 'commerce.purchase_approval.decided.v1') {
        return [
          {
            templateKey: `purchase.approval_${event.data.outcome}`,
            recipients: [event.data.requestedBy],
            variables: { link },
          },
        ];
      }
      return [
        {
          templateKey: 'purchase.approval_requested',
          recipients: [event.data.buyerOrgId],
          variables: {
            amount: money(event.data.amountPaise),
            expiresAt: event.data.expiresAt,
            link,
          },
        },
      ];
    }
    case 'commerce.invoice_match.hold_changed.v1':
      return [
        {
          templateKey: event.data.held
            ? 'marketplace.payout_held_finding'
            : 'marketplace.payout_hold_cleared',
          recipients: [event.data.sellerOrgId],
          variables: {
            link: appLink(domains, {
              kind: 'seller_marketplace_order',
              orderId: event.data.orderId,
            }),
          },
        },
      ];
    case 'commerce.seller_order.pickup_booked.v1':
      return [
        {
          templateKey: 'marketplace.pickup_booked',
          recipients: [event.data.sellerOrgId],
          variables: {
            slotDate: event.data.slotDate,
            slotFrom: event.data.slotFrom,
            slotTo: event.data.slotTo,
            changed: event.data.changed,
            link: appLink(domains, {
              kind: 'seller_marketplace_order',
              orderId: event.data.orderId,
            }),
          },
        },
      ];
    case 'commerce.seller_order.handover_disputed.v1':
      return [
        {
          templateKey: 'marketplace.handover_disputed',
          recipients: [event.data.sellerOrgId],
          variables: {
            link: appLink(domains, {
              kind: 'seller_marketplace_order',
              orderId: event.data.orderId,
            }),
          },
        },
      ];
    case 'projects.snag.moved.v1':
      return snagRoutes(event, domains);
    case 'payments.payment.returned.v1':
      return [
        {
          templateKey: 'payment.returned',
          recipients: [event.data.customerRef],
          variables: {
            amount: money(event.data.amountPaise),
            purposeLabel: `${PURPOSES[event.data.purpose] ?? 'order'} ${event.data.purposeRef}`,
            short: event.data.reason === 'bank_transfer_short',
          },
        },
      ];
    default:
      return [];
  }
}
