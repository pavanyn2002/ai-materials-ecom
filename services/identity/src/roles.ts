// System roles (docs/design/identity.md §3). Roles are code, not tables, until custom roles are
// needed; `satisfies` makes every listed permission a registered one.
import type { Permission } from '@platform/authz';

export const ORG_ROLES = {
  owner: [
    'org:read',
    'org:manage',
    'org:members:invite',
    'org:members:remove',
    'org:addresses:read',
    'org:addresses:manage',
    'org:templates:read',
    'org:templates:manage',
    'org:network:read',
    'org:network:manage',
    'org:scheduling:read',
    'org:scheduling:manage',
    'org:projects:read',
    'org:projects:manage',
    'org:projects:quote',
    'org:projects:site',
    'org:network:own_check',
    // The crew roster (crew-attendance.md Q6): owners and supervisors.
    'org:crew:manage',
    // Owners and accountants (pro-team.md §3).
    'org:money:read',
    'org:money:manage',
    // A seller's materials orders (materials-orders.md §5).
    'org:orders:read',
    'org:orders:manage',
    // The driver's pickup code at the seller's door (pickup-otp.md Q2); members too.
    'org:pickups:confirm',
    // A seller's locations, offers and stock (offers.md Q9); members read them with orders.
    'org:offers:manage',
    // The seller's counter (seller-pos.md Q1): members bill, owners set it up.
    'org:pos:sell',
    'org:pos:manage',
    // API keys, webhooks and Tally (seller-api.md Q1): owners only.
    'org:integrations:manage',
    // The off-platform toolkit (toolkit.md Q1): owners and estimators keep it, accountants read.
    'org:toolkit:read',
    'org:toolkit:manage',
    // A buying organisation's purchases (purchasing.md P1, P5): owners prepare and place them,
    // approve them and keep the approval policy that names who else approves (P10, TD-05).
    'org:purchases:read',
    'org:purchases:prepare',
    'org:purchases:place',
    'org:purchases:approve',
    // What arrives at its sites (goods-receiving.md R3, TD-10): owners and receivers.
    'org:purchases:receive',
    // A business's site stock (site-inventory.md S11, TD-26): owners and custodians keep it.
    'org:stock:keep',
    // A designer business's design work (design-architecture.md, TX-01): owners keep it.
    'org:design:read',
    'org:design:manage',
    // An owner's machines for hire and their bookings (equipment-rental.md §4, TX-06): owners.
    'org:rentals:manage',
  ],
  member: [
    'org:read',
    'org:addresses:read',
    'org:templates:read',
    'org:network:read',
    'org:scheduling:read',
    'org:projects:read',
    'org:orders:read',
    'org:pickups:confirm',
    'org:pos:sell',
    // Members see the business's BOQs and sites; preparing them is the purchaser's (P1).
    'org:purchases:read',
  ],
  // A buying organisation's purchaser (purchasing.md P1, TD-02): prepares its purchases (BOQs,
  // sites, the cart from them, a saved purchase handed to one who places: P5) without its money or
  // its team, and without placing an order.
  purchaser: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:purchases:prepare'],
  // A buying organisation's receiver at its sites (goods-receiving.md R3, TD-10): records what
  // arrived, line by line, without preparing, placing or approving purchases, or any money.
  receiver: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:purchases:receive'],
  // A buying organisation's custodian of its site stock (site-inventory.md S11, TD-26): issues goods
  // to crews, records their use, returns and waste, counts and moves stock between its sites,
  // without preparing, placing, approving or receiving purchases, or any money.
  custodian: ['org:read', 'org:addresses:read', 'org:purchases:read', 'org:stock:keep'],
  // A vendor's team (pro-team.md §3): each role gets only its part of Pro.
  estimator: [
    'org:read',
    'org:addresses:read',
    'org:templates:read',
    'org:network:read',
    'org:network:own_check',
    'org:scheduling:read',
    'org:projects:read',
    'org:projects:quote',
    'org:toolkit:read',
    'org:toolkit:manage',
  ],
  supervisor: [
    'org:read',
    'org:addresses:read',
    'org:templates:read',
    'org:network:read',
    'org:network:own_check',
    'org:scheduling:read',
    'org:projects:read',
    'org:projects:site',
    'org:crew:manage',
  ],
  accountant: [
    'org:read',
    'org:addresses:read',
    'org:network:read',
    'org:network:own_check',
    'org:projects:read',
    'org:money:read',
    'org:toolkit:read',
  ],
} as const satisfies Record<string, readonly Permission[]>;

/** Roles only some organisation kinds may use (T1); a role not listed fits every kind. */
const ORG_ROLE_KINDS: Partial<Record<keyof typeof ORG_ROLES, readonly string[]>> = {
  estimator: ['vendor'],
  supervisor: ['vendor'],
  accountant: ['vendor'],
  // Businesses that buy materials for work: contractors (vendors) and trade buyers (P1).
  purchaser: ['vendor', 'trade_buyer'],
  receiver: ['vendor', 'trade_buyer'],
  custodian: ['vendor', 'trade_buyer'],
};

export const roleFitsOrg = (role: keyof typeof ORG_ROLES, orgKind: string): boolean =>
  ORG_ROLE_KINDS[role]?.includes(orgKind) ?? true;

const FINANCE = [
  'commerce:read',
  // Shipments' freight and e-way bills (logistics.md §4).
  'logistics:read',
  // ops-finance.md §4: Finance reads the audit logs and refunds holds no one disputes
  // (captures that landed for a cancelled job or order).
  'audit:read',
  'payments:hold:refund',
  // Finance decides when a disputed hold's money may move again: clearing any dispute (R1-52).
  'finance:hold:clear_dispute',
  'finance:hold:refund_disputed',
  'finance:settlement:import',
  'finance:reconciliation:run',
  'finance:reconciliation:read',
  'finance:reconciliation:resolve',
  'finance:payout:retry',
  // FG-12: a payee's debt after a refund made once it was paid, written off by two people.
  'finance:set_off:write_off',
  // E-invoices the IRP refused, sent again; an IRN cancelled within 24 hours (R3-18).
  'finance:einvoice:manage',
  'payments:intent:read',
  'payments:hold:read',
  'payments:customer:read',
  'payments:tax:read',
  'payments:tax:summary',
  'payments:invoice:read',
  'payments:link:create',
  'payments:payee:read',
  'ledger:export',
  'pricing:read',
  // Sellers' monthly ad invoices, run now when the job has not (sponsored-placement.md §5).
  'ads:read',
  'ads:invoices:issue',
  'media:read',
  'network:read',
  'catalogue:read',
  'ledger:balance:read',
  'ledger:entry:read',
  'ledger:entry:create',
  // Settings (configuration.md §4, Q3): statutory values and packs, and the second person.
  'config:read',
  'config:tax:manage',
  'config:activate',
  // The Customise console, read only (adaptability.md §3): definitions and their drafts.
  'customise:read',
  // The city registry with each city's GST registration (cities.md §4).
  'cities:read',
  // The personal-data breach register, read only: Finance answers for payment data (FG-07).
  'privacy:breaches:read',
] as const satisfies readonly Permission[];

const SUPPORT = [
  'commerce:read',
  // Where a customer's delivery is (logistics.md §4).
  'logistics:read',
  'reviews:read',
  // A customer's feedback from vendors, beside their tickets (two-way-feedback.md §3).
  'feedback:read',
  'support:read',
  'support:manage',
  // Customers' warranties, and voiding one registered in error (warranties.md §4).
  'aftersales:read',
  'aftersales:manage',
  'audit:read',
  'users:read',
  'users:sessions:revoke',
  'payments:intent:read',
  'payments:hold:read',
  // Raising only: clearing a dispute is Finance's (R1-52).
  'payments:hold:dispute',
  'payments:customer:read',
  'payments:invoice:read',
  'comms:read',
  'comms:resend',
  'templates:read',
  'media:read',
  'network:read',
  'catalogue:read',
  'scheduling:read',
  'projects:read',
  'comms:inbox:read',
  'comms:inbox:reply',
  'crm:read',
  // Data requests: the queue, and retrying or closing one (data-rights.md §4.1).
  'privacy:requests:read',
  'privacy:requests:manage',
  // Takedown orders: Support records them, removes the content and replies (FG-02).
  'takedowns:read',
  'takedowns:manage',
  // The personal-data breach register, read only: Support answers the people affected (FG-07).
  'privacy:breaches:read',
] as const satisfies readonly Permission[];

const OPS = [
  // The AMC plan catalogue and its prices per city (amc-plans.md §4).
  'aftersales:plans:manage',
  'commerce:read',
  'commerce:manage',
  // Four-eyes in the code: whoever asks for a release, refund or reject cannot approve it (R1-52).
  'commerce:claims:resolve',
  // Shipments, holidays and parcel defaults (logistics.md §4).
  'logistics:read',
  'logistics:manage',
  'reviews:read',
  'reviews:moderate',
  // Vendors' ratings of customers and the platform's ratings (two-way-feedback.md §4).
  'feedback:read',
  'support:read',
  'support:manage',
  // Customers' warranties, and voiding one registered in error (warranties.md §4).
  'aftersales:read',
  'aftersales:manage',
  'users:read',
  'orgs:read',
  'audit:read',
  'templates:read',
  'pricing:read',
  // Sellers' sponsored campaigns: review, suspend and reinstate (sponsored-placement.md §7).
  'ads:read',
  'ads:manage',
  // The market-rate bands recomputed on request (market-rates.md §4).
  'pricing:market_rates:refresh',
  // Referrals waiting for review: Ops approve or void them (growth.md §3).
  'growth:read',
  'growth:manage',
  // {Brand} Certified's practical checks, by two people (certification.md B5).
  'growth:certification:check',
  'media:read',
  'network:read',
  'network:manage',
  'catalogue:read',
  'catalogue:manage',
  'content:edit',
  'content:publish',
  'scheduling:read',
  'scheduling:manage',
  'projects:read',
  'projects:manage',
  'projects:disputes:resolve',
  // Naming and changing a project's internal owner (projects.md §11, TP-13).
  'projects:owners:assign',
  'comms:inbox:read',
  'comms:inbox:reply',
  'crm:read',
  'crm:manage',
  'ai:read',
  // The data-request queue, read only (data-rights.md §4.1).
  'privacy:requests:read',
  // Takedown orders, read only (intermediary-takedowns.md §4, FG-02).
  'takedowns:read',
  // The personal-data breach register: Ops record breaches, steps and notices (FG-07,
  // dpdp-loose-ends.md §4); admins have it through OPS.
  'privacy:breaches:read',
  'privacy:breaches:manage',
  // The city registry and each city's readiness (cities.md §4).
  'cities:read',
  // The Customise console, read only (adaptability.md §3): definitions and their drafts.
  'customise:read',
] as const satisfies readonly Permission[];

export const STAFF_ROLES = {
  admin: [
    ...new Set<Permission>([
      'staff:manage',
      'roles:read',
      'roles:assign',
      'config:read',
      // Settings (configuration.md §4): commercial and brand keys, and the second person.
      'config:manage',
      'config:brand:manage',
      'config:activate',
      'users:suspend',
      // Opening a partner's business and inviting its owner (platform-mode.md §5).
      'orgs:manage',
      'comms:routing:manage',
      'comms:suppressions:manage',
      'comms:templates:submit',
      'crm:admin',
      'templates:manage',
      'templates:publish',
      'pricing:manage',
      'ai:manage',
      'promotions:manage',
      // The referral and points programme, and deciding flagged referrals (growth.md §4).
      'growth:read',
      'growth:manage',
      // A trade's house-keeping reading (services-and-pages.md S2, D38).
      'network:trades:classify',
      // The payment plan settings and each service's default plan (milestone-plans.md L2).
      'projects:plans:configure',
      // Adding, changing, launching and pausing a city (cities.md §4).
      'cities:manage',
      // Definitions (adaptability.md §3): drafting every kind; activating is config:activate.
      'customise:read',
      'customise:manage',
      'approvals:policies:manage',
      'providers:manage',
      'webhooks:manage',
      // Statutory values are Finance's alone (configuration.md §4): an admin does not edit them.
      ...FINANCE.filter((p) => p !== 'config:tax:manage'),
      ...SUPPORT,
      ...OPS,
    ]),
  ],
  finance: FINANCE,
  support: SUPPORT,
  ops: OPS,
} satisfies Record<string, readonly Permission[]>;

export type OrgRole = keyof typeof ORG_ROLES;
export type StaffRole = keyof typeof STAFF_ROLES;

export const isOrgRole = (role: string): role is OrgRole => role in ORG_ROLES;

export const orgRolePermissions = (role: string): readonly Permission[] =>
  isOrgRole(role) ? ORG_ROLES[role] : [];

export const isStaffRole = (role: string): role is StaffRole => role in STAFF_ROLES;

export const staffRolePermissions = (role: string): readonly Permission[] =>
  isStaffRole(role) ? STAFF_ROLES[role] : [];
