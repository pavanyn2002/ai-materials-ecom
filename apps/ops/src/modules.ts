// The Ops module registry (plan R0-09): the left navigation is built from this list, filtered by
// what the signed-in staff member may do. R1 modules add an entry here and a route folder. Each
// module of one product names its part (editions.md §4.4, FE-03): an edition without it hides it.
import type { EditionPart } from '@platform/kernel';

/** The navigation's sections, in order. */
export const SECTIONS = ['Work', 'Finance', 'Admin'] as const;

export interface OpsModule {
  key: string;
  label: string;
  href: string;
  section: (typeof SECTIONS)[number];
  /**
   * Shown only to staff holding this permission (any one of them, for a list); ANY_STAFF shows it
   * to every staff member.
   */
  permission: string | readonly string[];
  /** The part of the edition it belongs to (editions.md §2); none: the shared base. */
  part?: EditionPart;
}

/** A module every staff member sees (Ops' task queue: each sees only their own tasks). */
export const ANY_STAFF = '*';

export const MODULES: OpsModule[] = [
  {
    key: 'reconciliation',
    label: 'Reconciliation breaks',
    href: '/queues/reconciliation',
    section: 'Finance',
    permission: 'finance:reconciliation:read',
  },
  {
    key: 'approvals',
    label: 'Approvals',
    href: '/finance/approvals',
    section: 'Finance',
    permission: ['finance:hold:refund_disputed', 'ledger:entry:create'],
  },
  {
    key: 'holds',
    label: 'Holds',
    href: '/finance/holds',
    section: 'Finance',
    permission: 'payments:hold:read',
  },
  {
    key: 'payouts',
    label: 'Payouts',
    href: '/finance/payouts',
    section: 'Finance',
    permission: 'payments:hold:read',
  },
  // Refunds after a payout, taken from the payee's next payouts (money-edges.md M2, FG-12).
  {
    key: 'set-offs',
    label: 'Set-offs',
    href: '/finance/set-offs',
    section: 'Finance',
    permission: 'payments:hold:read',
  },
  // Large projects' money at the escrow bank and its statements (bank-escrow.md §6, R2-66).
  {
    key: 'escrow',
    part: 'projects',
    label: 'Bank escrow',
    href: '/finance/escrow',
    section: 'Finance',
    permission: 'finance:reconciliation:read',
  },
  // Vendors' monthly fee per active workspace project (project-billing.md §7, TV-03).
  {
    key: 'project-billing',
    part: 'projects',
    label: 'Project billing',
    href: '/finance/project-billing',
    section: 'Finance',
    permission: 'projects:read',
  },
  // A supplier's requests to a partner lender and its consents (lender-financing.md §6, TX-05).
  {
    key: 'invoice-discounting',
    part: 'financing.invoiceDiscounting',
    label: 'Invoice discounting',
    href: '/finance/invoice-discounting',
    section: 'Finance',
    permission: 'finance:reconciliation:read',
  },
  {
    key: 'entries',
    label: 'Manual entries',
    href: '/finance/entries',
    section: 'Finance',
    permission: 'ledger:entry:read',
  },
  {
    key: 'tax',
    label: 'Tax returns',
    href: '/finance/tax',
    section: 'Finance',
    permission: 'payments:tax:read',
  },
  // The IRP's queue: documents waiting for their IRN or refused (adaptability.md §4.4.1, FS-04).
  {
    key: 'einvoices',
    label: 'E-invoices',
    href: '/finance/einvoices',
    section: 'Finance',
    permission: 'payments:tax:read',
  },
  // Pro subscriptions charged, invoiced and posted, by month (pro-subscription.md, R3-07; FS-04).
  {
    key: 'subscriptions',
    part: 'app.pro',
    label: 'Subscription reconciliation',
    href: '/finance/subscriptions',
    section: 'Finance',
    permission: 'finance:reconciliation:read',
  },
  {
    key: 'export',
    label: 'Ledger export',
    href: '/finance/export',
    section: 'Finance',
    permission: 'ledger:export',
  },
  {
    key: 'materials-orders',
    part: 'link.projectMaterials',
    label: 'Materials orders',
    href: '/queues/materials-orders',
    section: 'Work',
    permission: 'commerce:read',
  },
  // Buyers' RFQs for bulk quantities and their bids (rfqs.md §4); commerce:manage cancels one.
  {
    key: 'rfqs',
    part: 'commerce',
    label: 'RFQs',
    href: '/queues/rfqs',
    section: 'Work',
    permission: 'commerce:read',
  },
  {
    key: 'projects',
    part: 'projects',
    label: 'Projects',
    href: '/projects',
    section: 'Work',
    permission: 'projects:read',
  },
  // How enquiries and projects came, and enquiries sent to vendors from their profiles
  // (public-directory.md §7, TV-04).
  {
    key: 'directory',
    part: 'network.pro',
    label: 'Directory and sources',
    href: '/directory',
    section: 'Work',
    permission: 'projects:read',
  },
  // Calendars (scheduling.md §4, FS-06): hours, time off, bookings and booking for someone.
  {
    key: 'calendars',
    label: 'Calendars',
    href: '/scheduling',
    section: 'Work',
    permission: 'scheduling:read',
  },
  // Internal owners (projects.md §11, TP-13): the projects the signed-in staff member owns, and
  // the unowned ones.
  {
    key: 'my-projects',
    part: 'projects',
    label: 'My projects',
    href: '/projects/list',
    section: 'Work',
    permission: 'projects:read',
  },
  // Projects running late (delay-terms.md D7, FN TP-01): past the slip alert's threshold, and
  // hold-ups the customer disputed.
  {
    key: 'projects-late',
    part: 'projects',
    label: 'Running late',
    href: '/projects/delays',
    section: 'Work',
    permission: 'projects:read',
  },
  // Design engagements read across customers and designers (design-architecture.md §11, FG-11).
  {
    key: 'design',
    part: 'design',
    label: 'Design engagements',
    href: '/projects/design',
    section: 'Work',
    permission: 'projects:read',
  },
  // Presales review (operations-gaps.md §3): vendors' quote versions before the customer sees
  // them; projects:manage approves or returns one.
  {
    key: 'quote-review',
    part: 'projects',
    label: 'Quotes to review',
    href: '/queues/quotes',
    section: 'Work',
    permission: 'projects:read',
  },
  // Customer revision requests held for triage (projects.md §14; TP-08): empty
  // unless the approval policy projects.revision.forward turns triage on.
  {
    key: 'revision-triage',
    part: 'projects',
    label: 'Revision requests',
    href: '/queues/revisions',
    section: 'Work',
    permission: 'projects:read',
  },
  {
    key: 'price-lists',
    part: 'commerce',
    label: 'Seller price lists',
    href: '/commerce/price-lists',
    section: 'Work',
    permission: 'commerce:read',
  },
  {
    key: 'offers',
    part: 'commerce',
    label: 'Seller offers and stock',
    href: '/commerce/offers',
    section: 'Work',
    permission: 'commerce:read',
  },
  {
    key: 'reviews',
    label: 'Reviews',
    href: '/queues/reviews',
    section: 'Work',
    permission: 'reviews:read',
  },
  // Customers' downloads and erasures that need a person (data-rights.md §4.1).
  {
    key: 'data-requests',
    label: 'Data requests',
    href: '/queues/data-requests',
    section: 'Work',
    permission: 'privacy:requests:read',
  },
  // Court and government takedown orders and urgent complaints, overdue first
  // (intermediary-takedowns.md §8, FG-02).
  {
    key: 'takedowns',
    label: 'Takedown orders',
    href: '/takedowns',
    section: 'Work',
    permission: 'takedowns:read',
  },
  // The personal-data breach register with its notices' clocks (dpdp-loose-ends.md §8, FG-07).
  {
    key: 'breaches',
    label: 'Data breaches',
    href: '/breaches',
    section: 'Work',
    permission: 'privacy:breaches:read',
  },
  // Two-way feedback on projects and quick jobs (two-way-feedback.md): Projects' (E-D3).
  {
    key: 'feedback',
    part: 'feedback',
    label: 'Feedback',
    href: '/feedback',
    section: 'Work',
    permission: 'feedback:read',
  },
  {
    key: 'network',
    label: 'Vendors & sellers',
    href: '/queues/network',
    section: 'Work',
    permission: 'network:read',
  },
  {
    key: 'staff',
    label: 'Staff and roles',
    href: '/admin/staff',
    section: 'Admin',
    permission: 'staff:manage',
  },
  // What each staff and business role allows (identity.md §3, FS-03), read only.
  {
    key: 'roles',
    label: 'Roles',
    href: '/admin/roles',
    section: 'Admin',
    permission: 'roles:read',
  },
  // Cities (cities.md §4.4): the registry, each city's GSTIN and service area, launch and pause.
  {
    key: 'cities',
    label: 'Cities',
    href: '/admin/cities',
    section: 'Admin',
    permission: 'cities:read',
  },
  { key: 'audit', label: 'Audit log', href: '/audit', section: 'Admin', permission: 'audit:read' },
  {
    key: 'pricing',
    label: 'Fees and commission',
    href: '/admin/pricing',
    section: 'Admin',
    permission: 'pricing:read',
  },
  // Promotions (promotions.md §6): coupons, automatic discounts and first-order offers the
  // platform funds. Everyone who reads pricing sees them; promotions:manage changes them.
  {
    key: 'promotions',
    part: 'pricing.promotions',
    label: 'Promotions',
    href: '/admin/promotions',
    section: 'Admin',
    permission: 'pricing:read',
  },
  // Sponsored campaigns (sponsored-placement.md §7): review, suspend and reinstate sellers' ads.
  {
    key: 'ads',
    part: 'ads',
    label: 'Sponsored ads',
    href: '/admin/ads',
    section: 'Admin',
    permission: 'ads:read',
  },
  // Referrals and trade points (growth.md §3, §4, G6): the referrals, flagged ones first, and the
  // programme. growth:read sees them; growth:manage decides flagged ones and saves the programme.
  {
    key: 'referrals',
    label: 'Referrals',
    href: '/admin/referrals',
    section: 'Admin',
    permission: 'growth:read',
  },
  // The Pro plan (pro-subscription.md §4): its price, trial and seats, and the businesses on it.
  // network:read sees it; network:manage saves the plan.
  {
    key: 'pro-plan',
    part: 'app.pro',
    label: 'Pro plan',
    href: '/admin/pro',
    section: 'Admin',
    permission: 'network:read',
  },
  {
    key: 'rate-cards',
    part: 'pricing.rateCards',
    label: 'Rate cards',
    href: '/admin/rate-cards',
    section: 'Admin',
    permission: 'pricing:read',
  },
  // Market rates (market-rates.md §7): signed contracts' typical rates per city, the samples, and
  // a refresh (pricing:market_rates:refresh).
  {
    key: 'market-rates',
    part: 'pricing.marketRates',
    label: 'Market rates',
    href: '/admin/market-rates',
    section: 'Admin',
    permission: 'pricing:read',
  },
  // A new line of work (services-and-pages.md §1): the trades vendors pick, and the services with
  // their work items that leads and quotes run on, and the groups the site lists their public
  // pages under (each page is written on its service).
  // AMC plans (amc-plans.md §4): the catalogue priced per city, and customers' plans.
  {
    key: 'amc',
    part: 'aftersales.amc',
    label: 'AMC plans',
    href: '/admin/amc',
    section: 'Admin',
    permission: 'aftersales:read',
  },
  {
    key: 'trades',
    part: 'network.pro',
    label: 'Trades',
    href: '/admin/trades',
    section: 'Admin',
    permission: 'network:read',
  },
  {
    key: 'services',
    part: 'catalogue.services',
    label: 'Services and work items',
    href: '/admin/services',
    section: 'Admin',
    permission: 'catalogue:read',
  },
  {
    key: 'service-groups',
    part: 'catalogue.services',
    label: 'Service groups',
    href: '/admin/service-groups',
    section: 'Admin',
    permission: 'catalogue:read',
  },
  {
    key: 'templates',
    label: 'Platform templates',
    href: '/admin/templates',
    section: 'Admin',
    permission: 'templates:read',
  },
  // Payment plans (milestone-plans.md §1, §3): the rules every plan is checked against and each
  // service's default plan. Ops with projects:read see them; projects:plans:configure changes them.
  {
    key: 'payment-plans',
    part: 'projects',
    label: 'Payment plans',
    href: '/admin/payment-plans',
    section: 'Admin',
    permission: 'projects:read',
  },
  {
    key: 'slas',
    label: 'SLAs',
    href: '/admin/slas',
    section: 'Admin',
    // The SLAs are settings (configuration.md §10 S3): the staff who work to them (support and Ops,
    // projects:read) read them through a narrow route; who reads settings reads them too.
    permission: ['projects:read', 'config:read'],
  },
  {
    key: 'ai',
    label: 'AI assists',
    href: '/admin/ai',
    section: 'Admin',
    permission: 'ai:read',
  },
  {
    key: 'config',
    label: 'Configuration',
    href: '/admin/config',
    section: 'Admin',
    permission: 'config:read',
  },
  // The Settings console (configuration.md §4.1): its own layout and navigation at /settings.
  {
    key: 'settings',
    label: 'Settings',
    href: '/settings',
    section: 'Admin',
    permission: 'config:read',
  },
  // Approval steps waiting for the viewer, their requests and delegations (adaptability.md §6.2,
  // R3-27): any staff member may be named an approver; these permissions cover every staff role.
  {
    key: 'approval-steps',
    label: 'My approvals',
    href: '/settings/approvals',
    section: 'Work',
    permission: ['customise:read', 'support:read', 'config:read'],
  },
  // The Customise group (adaptability.md §3): definitions and their drafts, beside the settings.
  {
    key: 'customise',
    label: 'Customise',
    href: '/settings/customise',
    section: 'Admin',
    permission: 'customise:read',
  },
  // Records found by their custom fields (adaptability.md §6.1, R3-25): one list per record type.
  {
    key: 'custom-fields',
    label: 'Custom fields',
    href: '/custom-fields',
    section: 'Work',
    permission: ['projects:read', 'crm:read', 'support:read', 'network:read', 'commerce:read'],
  },
  {
    key: 'field',
    part: 'projects',
    label: 'Field mode',
    href: '/field',
    section: 'Work',
    permission: 'projects:manage',
  },
  {
    key: 'support',
    label: 'Support desk',
    href: '/support',
    section: 'Work',
    permission: 'support:read',
  },
  // The aftersales queue (warranties.md §4): warranty claims and paid service requests, deadlines
  // first; aftersales:manage takes, books, overrides and closes them.
  {
    key: 'aftersales',
    label: 'Aftersales',
    href: '/aftersales',
    section: 'Work',
    permission: 'aftersales:read',
  },
  {
    key: 'dispatch',
    part: 'projects',
    label: 'Dispatch',
    href: '/queues/quick-jobs',
    section: 'Work',
    permission: 'projects:read',
  },
  // Enquiries for lines sold by visit and booking (adaptability.md §5.2, R3-23): the queue, each
  // enquiry's steps, and offerings to review; crm:manage acts on them.
  {
    key: 'enquiries',
    part: 'enquiries',
    label: 'Enquiries',
    href: '/queues/enquiries',
    section: 'Work',
    permission: 'crm:read',
  },
  // {Brand} Certified (certification.md B5): practical checks on vendors' real jobs, recorded by
  // one member and confirmed by another (growth:certification:check); growth:read sees them.
  {
    key: 'certification',
    part: 'growth.certification',
    label: 'Certification checks',
    href: '/queues/certification',
    section: 'Work',
    permission: 'growth:read',
  },
  // Marketplace operations (marketplace-operations.md §1, §9 Q5): products, collections and
  // sellers' proposals; the marketplace orders that need a person.
  {
    key: 'catalogue',
    part: 'catalogue.products',
    label: 'Catalogue',
    href: '/catalogue',
    section: 'Work',
    permission: 'catalogue:read',
  },
  {
    key: 'marketplace',
    part: 'commerce',
    label: 'Marketplace orders',
    href: '/marketplace',
    section: 'Work',
    permission: 'commerce:read',
  },
  // The order exception workspace and shared trips (ops-order-operations.md, FS-01).
  {
    key: 'order-exceptions',
    part: 'commerce',
    label: 'Order exceptions',
    href: '/marketplace/exceptions',
    section: 'Work',
    permission: 'commerce:read',
  },
  {
    key: 'shared-trips',
    part: 'logistics',
    label: 'Shared trips',
    href: '/marketplace/trips',
    section: 'Work',
    permission: 'commerce:read',
  },
  // Test certificates across orders: mismatches first (material-proof.md §10 Q5, FG-11).
  {
    key: 'certificates',
    part: 'commerce',
    label: 'Test certificates',
    href: '/marketplace/certificates',
    section: 'Work',
    permission: 'commerce:read',
  },
  // The carrier's shipments, holidays and parcel sizes (logistics.md §4, §10; FS-04).
  {
    key: 'shipments',
    part: 'logistics',
    label: 'Shipments',
    href: '/marketplace/shipments',
    section: 'Work',
    permission: 'logistics:read',
  },
  // The lead inbox (crm.md §3, §5, §11): leads with their first-response deadlines and the
  // pipeline; presales agents, call scripts and quick replies.
  {
    key: 'crm',
    label: 'Lead inbox',
    href: '/crm',
    section: 'Work',
    permission: 'crm:read',
  },
  {
    key: 'crm-admin',
    label: 'Presales agents and snippets',
    href: '/admin/crm',
    section: 'Admin',
    permission: 'crm:read',
  },
  // Ops' tasks that automations make (adaptability.md §6.3, R3-29): each staff member's own, and
  // their permissions'. Last, so no one lands on it first.
  {
    key: 'tasks',
    label: 'My tasks',
    href: '/tasks',
    section: 'Work',
    permission: ANY_STAFF,
  },
];

/**
 * The modules this staff member may open in this edition: by permission, then by part (every part
 * on when no edition is given, as Combined).
 */
export const modulesFor = (
  permissions: readonly string[],
  parts?: Readonly<Partial<Record<EditionPart, boolean>>>,
) =>
  MODULES.filter(
    (module) =>
      [module.permission].flat().some((p) => p === ANY_STAFF || permissions.includes(p)) &&
      (module.part === undefined || (parts?.[module.part] ?? true)),
  );
