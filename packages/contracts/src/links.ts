// Deep links in messages (R1 plan §5.8, docs/design/messaging.md M7): every notification can open
// the exact screen. These routes are the contract the apps serve (R1-17, R1-24). The caller passes
// its deployment's app addresses (its settings, else @brand/config's domains for the environment),
// so a link is always on the deployment's own domains.

export type LinkTarget =
  | { kind: 'booking'; bookingId: string; audience: 'customer' | 'vendor' }
  | { kind: 'project'; projectId: string }
  | { kind: 'vendor_project'; projectId: string }
  // The vendor's home, for a project it can no longer open (a quote not selected, TP-19).
  | { kind: 'vendor_home' }
  // Questions on quote lines (docs/design/quote-comparison.md §5): the customer's comparison, the
  // vendor's questions page.
  | { kind: 'project_quotes'; projectId: string }
  | { kind: 'vendor_quote_questions'; projectId: string }
  // A completed project's review form (reviews.md §10), and the project's page in Ops.
  | { kind: 'project_review'; projectId: string }
  | { kind: 'staff_project'; projectId: string }
  | { kind: 'job'; jobId: string }
  | { kind: 'vendor_job'; jobId: string }
  | { kind: 'vendor_jobs' }
  | { kind: 'job_review'; jobId: string }
  | { kind: 'payouts' }
  | { kind: 'materials_order'; orderId: string }
  // The same orders as Ops work them: a materials order, and a seller's part of a marketplace
  // order (FI-13: a staff alert opens Ops, never the customer's page).
  | { kind: 'staff_materials_order'; orderId: string }
  | { kind: 'staff_marketplace_order'; orderId: string }
  | { kind: 'seller_order'; orderId: string }
  // Marketplace orders (docs/design/marketplace-orders.md §5): the customer's checkout, the seller's part.
  | { kind: 'checkout'; checkoutId: string }
  // The same checkout for a vendor's team, who buy for a job in Pro (procurement.md §4): Pro sends
  // them to the job's purchases, or to the customer site for one bought there.
  | { kind: 'vendor_checkout'; checkoutId: string }
  | { kind: 'rfq'; rfqId: string }
  // A scheduled reorder on its day (docs/design/trade-extras.md E3).
  | { kind: 'reorder'; reorderId: string }
  // A business's BOQ's need-by schedule (docs/design/need-by.md N4), opened as that business.
  | { kind: 'boq_schedule'; boqId: string; orgId: string }
  // A business's credit account with its suppliers (docs/design/supplier-credit.md D13), as that business.
  | { kind: 'supplier_credit'; orgId: string }
  // A business's GSTR-2B reconciliation for a period (docs/design/gstr2b-reconciliation.md G-N1).
  | { kind: 'gstr2b_period'; orgId: string; period: string }
  | { kind: 'seller_marketplace_order'; orderId: string }
  | { kind: 'seller_offer'; offerId: string }
  | { kind: 'verification' }
  | { kind: 'lead'; leadId: string }
  // An application started on WhatsApp, opened in its app with a one-time link (R2-62,
  // whatsapp-onboarding.md §6.2).
  | { kind: 'whatsapp_application'; token: string; audience: 'vendor' | 'seller' | 'trade' }
  // A referral rewarded (growth.md §5, notification-preferences.md §6): where each party sees it.
  | { kind: 'referral'; audience: 'customer' | 'trade' | 'vendor' }
  | { kind: 'support_ticket'; ticketId: string; audience: 'customer' | 'staff' }
  // A warranty in the customer's wallet (warranties.md §4).
  | { kind: 'warranty'; warrantyId: string }
  // An AMC plan in the customer's area (amc-plans.md §4).
  | { kind: 'amc_plan'; subscriptionId: string }
  // A service request or claim (warranties.md §4): the customer's, the vendor's revisit, the
  // seller's claim, or Ops' aftersales queue.
  | {
      kind: 'service_request';
      requestId: string;
      audience: 'customer' | 'vendor' | 'seller' | 'staff';
    }
  // Handoffs (handoff-notifications.md, FG-10): a rental booking as its renter or owner sees it,
  // a design engagement as its customer or designer, a wage run, a purchase approval as its
  // business, and a project's snags in Pro. A vendor's team hires machines from Pro
  // (`vendor_renter`), where the hire's page is.
  | { kind: 'rental_booking'; bookingId: string; audience: 'renter' | 'vendor_renter' | 'owner' }
  | { kind: 'design_engagement'; engagementId: string; audience: 'customer' | 'designer' }
  | { kind: 'wage_run'; runId: string }
  | { kind: 'purchase_approval'; approvalId: string; orgId: string }
  | { kind: 'vendor_snags'; projectId: string }
  // An invitation to join a business (pro-team.md §4), opened in the app that lists it: each app
  // lists the invitations of its own kinds of business (FI-13).
  | {
      kind: 'invitation';
      orgKind: 'household' | 'vendor' | 'seller' | 'trade_buyer' | 'platform';
    };

export interface AppDomains {
  web: string;
  pro: string;
  ops: string;
  /** Seller Hub (R1-30); anchor sellers' links point at its order page. */
  seller: string;
}

/** Which app opens a target (customers use `web`, vendors `pro`, staff `ops`) and at which path. */
function route(target: LinkTarget): { app: keyof AppDomains; path: string } {
  switch (target.kind) {
    case 'booking': {
      const id = encodeURIComponent(target.bookingId);
      return target.audience === 'vendor'
        ? { app: 'pro', path: `/calendar/${id}` }
        : { app: 'web', path: `/account/bookings/${id}` };
    }
    case 'project':
      return { app: 'web', path: `/account/projects/${encodeURIComponent(target.projectId)}` };
    case 'vendor_project':
      return { app: 'pro', path: `/projects/${encodeURIComponent(target.projectId)}` };
    case 'vendor_home':
      return { app: 'pro', path: '/' };
    case 'project_quotes':
      return {
        app: 'web',
        path: `/account/projects/${encodeURIComponent(target.projectId)}/quotes`,
      };
    case 'vendor_quote_questions':
      return {
        app: 'pro',
        path: `/projects/${encodeURIComponent(target.projectId)}/questions`,
      };
    case 'project_review':
      return {
        app: 'web',
        path: `/account/projects/${encodeURIComponent(target.projectId)}/review`,
      };
    case 'staff_project':
      return { app: 'ops', path: `/projects/${encodeURIComponent(target.projectId)}` };
    // Quick jobs (docs/design/quick-jobs.md §6): the customer's job, the vendor's, the review.
    case 'job':
      return { app: 'web', path: `/account/jobs/${encodeURIComponent(target.jobId)}` };
    case 'vendor_job':
      return { app: 'pro', path: `/quick-jobs/${encodeURIComponent(target.jobId)}` };
    // A job taken off the vendor or cancelled is no longer theirs to open: their list instead.
    case 'vendor_jobs':
      return { app: 'pro', path: '/jobs' };
    case 'job_review':
      return { app: 'web', path: `/account/jobs/${encodeURIComponent(target.jobId)}/review` };
    // Materials orders (docs/design/materials-orders.md §6): the customer's order, the seller's.
    case 'materials_order':
      return {
        app: 'web',
        path: `/account/materials-orders/${encodeURIComponent(target.orderId)}`,
      };
    case 'staff_materials_order':
      return { app: 'ops', path: `/queues/materials-orders/${encodeURIComponent(target.orderId)}` };
    case 'staff_marketplace_order':
      return { app: 'ops', path: `/marketplace/orders/${encodeURIComponent(target.orderId)}` };
    case 'seller_order':
      return { app: 'seller', path: `/orders/${encodeURIComponent(target.orderId)}` };
    // Marketplace orders (docs/design/marketplace-orders.md §5): the storefront's order page
    // (R1-16) and Seller Hub's marketplace order page (R1-30).
    case 'checkout':
      return { app: 'web', path: `/account/orders/${encodeURIComponent(target.checkoutId)}` };
    case 'vendor_checkout':
      return { app: 'pro', path: `/purchases/${encodeURIComponent(target.checkoutId)}` };
    case 'rfq':
      return { app: 'web', path: `/account/rfqs/${encodeURIComponent(target.rfqId)}` };
    case 'reorder':
      return { app: 'web', path: `/account/reorders/${encodeURIComponent(target.reorderId)}` };
    case 'supplier_credit':
      return {
        app: 'web',
        path: `/account/purchases/credit?for=${encodeURIComponent(target.orgId)}`,
      };
    case 'gstr2b_period':
      return {
        app: 'web',
        path: `/account/purchases/gstr2b/${encodeURIComponent(target.period)}?for=${encodeURIComponent(target.orgId)}`,
      };
    case 'boq_schedule':
      return {
        app: 'web',
        path: `/account/boqs/${encodeURIComponent(target.boqId)}/schedule?for=${encodeURIComponent(target.orgId)}`,
      };
    case 'seller_marketplace_order':
      return { app: 'seller', path: `/seller-orders/${encodeURIComponent(target.orderId)}` };
    // A seller's offer whose stock ran low (docs/design/offers.md §5).
    case 'seller_offer':
      return { app: 'seller', path: `/offers/${encodeURIComponent(target.offerId)}` };
    // Support tickets (docs/design/support.md §5): the customer's ticket, or Support's desk.
    case 'support_ticket': {
      const id = encodeURIComponent(target.ticketId);
      return target.audience === 'staff'
        ? { app: 'ops', path: `/support/${id}` }
        : { app: 'web', path: `/account/support/${id}` };
    }
    case 'warranty':
      return { app: 'web', path: `/account/warranties/${encodeURIComponent(target.warrantyId)}` };
    case 'amc_plan':
      return { app: 'web', path: `/account/amc/${encodeURIComponent(target.subscriptionId)}` };
    case 'service_request': {
      const id = encodeURIComponent(target.requestId);
      switch (target.audience) {
        case 'vendor':
          return { app: 'pro', path: `/revisits/${id}` };
        case 'seller':
          return { app: 'seller', path: `/warranty-claims/${id}` };
        case 'staff':
          return { app: 'ops', path: `/aftersales/${id}` };
        default:
          return { app: 'web', path: `/account/service-requests/${id}` };
      }
    }
    case 'rental_booking': {
      const id = encodeURIComponent(target.bookingId);
      if (target.audience === 'owner') return { app: 'seller', path: `/rentals/bookings/${id}` };
      return target.audience === 'vendor_renter'
        ? { app: 'pro', path: `/machines/${id}` }
        : { app: 'web', path: `/account/rentals/${id}` };
    }
    case 'design_engagement': {
      const id = encodeURIComponent(target.engagementId);
      return target.audience === 'designer'
        ? { app: 'pro', path: `/design/${id}` }
        : { app: 'web', path: `/account/design/${id}` };
    }
    case 'wage_run':
      return { app: 'pro', path: `/labour/wages/${encodeURIComponent(target.runId)}` };
    case 'purchase_approval':
      return {
        app: 'web',
        path: `/account/purchases/approvals/${encodeURIComponent(target.approvalId)}?for=${encodeURIComponent(target.orgId)}`,
      };
    case 'vendor_snags':
      return { app: 'pro', path: `/projects/${encodeURIComponent(target.projectId)}/snags` };
    case 'invitation':
      switch (target.orgKind) {
        // A vendor's team accepts in Pro, a seller's in Seller Hub.
        case 'vendor':
          return { app: 'pro', path: '/setup' };
        case 'seller':
          return { app: 'seller', path: '/account' };
        case 'trade_buyer':
          return { app: 'web', path: '/account/trade' };
        // A household's invitations are listed with the customer's projects. No app lists the
        // platform's own organisation's, and nobody is invited to it by message; the customer's
        // account is the harmless place to land.
        default:
          return { app: 'web', path: '/account/projects' };
      }
    case 'payouts':
      return { app: 'pro', path: '/money/payouts' };
    case 'verification':
      return { app: 'pro', path: '/verification' };
    case 'lead':
      return { app: 'ops', path: `/crm/${encodeURIComponent(target.leadId)}` };
    case 'whatsapp_application': {
      const token = encodeURIComponent(target.token);
      if (target.audience === 'vendor') return { app: 'pro', path: `/whatsapp/${token}` };
      if (target.audience === 'seller') return { app: 'seller', path: `/whatsapp/${token}` };
      return { app: 'web', path: `/account/trade/whatsapp/${token}` };
    }
    case 'referral':
      return target.audience === 'vendor'
        ? { app: 'pro', path: '/refer' }
        : { app: 'web', path: target.audience === 'trade' ? '/account/trade' : '/account/refer' };
  }
}

export function appLink(domains: AppDomains, target: LinkTarget): string {
  const { app, path } = route(target);
  return `${domains[app].replace(/\/$/, '')}${path}`;
}
