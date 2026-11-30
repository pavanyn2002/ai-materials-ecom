// The permission registry. A route can only require a permission listed here, so a typo fails at
// boot instead of silently denying (or allowing) everyone. Roles are data in Identity; Identity
// expands roles to these exact strings, so checks here never deal with wildcards.
// Sources: docs/design/identity.md §3, payments-ledger.md §6, communications.md §7.
export const PERMISSIONS = [
  // identity: organisation members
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
  /** Pro team (pro-team.md §3): quote a job (estimators); post updates, finish work (supervisors). */
  'org:projects:quote',
  'org:projects:site',
  /** Start or withdraw one's own background check as a member (pro-team.md T4). */
  'org:network:own_check',
  /** A vendor's crew roster: workers without accounts (crew-attendance.md C1, Q6). */
  'org:crew:manage',
  /** A vendor's statements, payouts, invoices and payment links (docs/design/pro-app.md V8). */
  'org:money:read',
  'org:money:manage',
  /** A seller's materials orders: read, and confirm, invoice, dispatch, deliver (R1-11). */
  'org:orders:read',
  'org:orders:manage',
  /** Enter the carrier driver's pickup code, or ask for a new one (pickup-otp.md, R2-55). */
  'org:pickups:confirm',
  /** A seller's own locations, offers, stock and file sync (docs/design/offers.md §4, R1-12). */
  'org:offers:manage',
  /** The seller's counter (seller-pos.md Q1): bill, take returns and settle credit (members too). */
  'org:pos:sell',
  /** The counter's settings, tablets, number blocks and GST rows (owners). */
  'org:pos:manage',
  /** API keys, webhooks and the Tally bridge (seller-api.md Q1): owners. */
  'org:integrations:manage',
  // the seller API (R2-51, seller-api.md §4.1): held only by API keys, one per scope
  'sellerapi:offers:read',
  'sellerapi:stock:write',
  'sellerapi:prices:write',
  'sellerapi:orders:read',
  'sellerapi:orders:write',
  /** A vendor's own clients and their quotes, off the platform (toolkit.md Q1): read, keep. */
  'org:toolkit:read',
  'org:toolkit:manage',
  /**
   * A buying organisation's purchases (purchasing.md P1, TD-02): read its BOQs and sites; prepare
   * them (make, correct, cart a BOQ; open and close a site; save a purchase and hand it on); place
   * them (take a purchase handed on, and check out what carries the business's BOQ or site: TD-04).
   * Approve them (TD-05, purchasing.md P10): decide any request for approval, and keep the
   * business's approval policy, which names the other members who approve and their limits.
   * Receive them (TD-10, goods-receiving.md R3): record what arrived at a site, line by line, and
   * correct it; those who approve decide goods held for inspection and specification requests.
   */
  'org:purchases:read',
  'org:purchases:prepare',
  'org:purchases:place',
  'org:purchases:approve',
  'org:purchases:receive',
  /**
   * Keep a buying organisation's site stock (TD-26, site-inventory.md S11): issue goods to crews,
   * record their use, unused returns and waste, count the store, reverse a movement and send goods
   * to another of its sites. Owners and custodians, within the sites the business lets each keep.
   */
  'org:stock:keep',
  /**
   * A designer business's design work (design-architecture.md, TX-01): its profile and portfolio,
   * the engagements it was asked for, proposals, versions, quantity schedules and fee records.
   * Read it (members); keep it (owners and the designers they name).
   */
  'org:design:read',
  'org:design:manage',
  /**
   * An owner's machines for hire and the bookings made of them (equipment-rental.md §4, TX-06):
   * list and edit machines, block dates, confirm, hand over, take back and settle. Owners.
   */
  'org:rentals:manage',
  // identity: staff administration
  'users:read',
  /** Services that deliver messages (Communications) read verified contacts. */
  'users:contacts:read',
  /** Services that need a user's address (Projects' sites) resolve it by id. */
  'addresses:read',
  /** When a user or organisation was created, and an organisation's kind (growth.md G1). */
  'subjects:facts:read',
  /**
   * A staff member's name, status, cities and whether they hold a permission (projects.md §11,
   * TP-13): core-api checks who may own a project and names its owners.
   */
  'staff:facts:read',
  'users:suspend',
  'users:sessions:revoke',
  'orgs:read',
  /**
   * Open a vendor or seller business for someone and invite its owner (platform-mode.md §5): how
   * a company deployment, which takes no self-signup, brings in its subcontractors and suppliers.
   */
  'orgs:manage',
  'staff:manage',
  'roles:read',
  'roles:assign',
  'config:read',
  // settings (docs/design/configuration.md §4): commercial keys without a domain permission,
  // brand keys, statutory keys and packs, the second person, and other services' reads
  'config:manage',
  'config:brand:manage',
  'config:tax:manage',
  'config:activate',
  'config:internal:read',
  // the definition register (R3-13, adaptability.md §3): read the Customise console; draft fields,
  // stage templates, enquiry lines, automations, document templates and translation packs; and
  // the narrower admin kinds (approval policies, provider instances, webhook endpoints). The
  // second person is config:activate, as for settings.
  'customise:read',
  'customise:manage',
  'approvals:policies:manage',
  'providers:manage',
  'webhooks:manage',
  // provider instances (R3-32, adaptability.md §8): core-api asks the service that holds a kind's
  // adapters and secrets (Payments, Comms) to test an instance; the answer is ok or a reason
  'providers:internal:test',
  // cities (R3-01, docs/design/cities.md §4): the registry with each city's readiness, and adding,
  // changing, launching and pausing a city (admins)
  'cities:read',
  'cities:manage',
  'audit:read',
  'identity:clients:manage',
  // identity: other services
  'sessions:introspect',
  /** core-api checking a seller's API key (seller-api.md §4.1). */
  'apikeys:verify',
  /** core-api checks a session confirmed a step-up code before a data request (data-rights.md I1). */
  'sessions:step_up:read',
  // data rights (R2-64, data-rights.md §4): each service's part, for core-api only
  'privacy:data:export',
  'privacy:data:erase',
  /** The data requests that need a person (data-rights.md §4.1): read, retry and close them. */
  'privacy:requests:read',
  'privacy:requests:manage',
  /**
   * The register of personal-data breaches (dpdp-loose-ends.md §4, FG-07; DPDP Rules 2025 r.7):
   * reading it with its clocks; recording a breach, its steps, its notices and closing it.
   */
  'privacy:breaches:read',
  'privacy:breaches:manage',
  // payments and ledger
  'payments:intent:create',
  'payments:intent:read',
  'payments:hold:read',
  'payments:hold:release',
  'payments:hold:refund',
  /** Raise a dispute on a hold; a service also clears the disputes it raised itself. */
  'payments:hold:dispute',
  'payments:hold:schedule',
  /** Register workers' payout details and pay a wage run's lines from the business's account (wage-payouts.md). */
  'payments:wage_payouts:write',
  'payments:customer:read',
  /** The tax returns' inputs (GSTR-8, 194-O with full PANs): Finance staff only (SVC-13). */
  'payments:tax:read',
  /** A payee's year-to-date gross, TDS and TCS, for Pricing's 194-O threshold (SVC-13). */
  'payments:tax:summary',
  /** Onboarding a payee, and marking it outdated or replacing it when its details change. */
  'payments:submerchant:create',
  'payments:submerchant:read',
  'ledger:balance:read',
  'ledger:entry:read',
  'ledger:entry:create',
  // finance (staff). Releases come only from the service that owns the hold (R1-52).
  'finance:hold:refund_disputed',
  /** Clearing any party's dispute on a hold (R1-52); Support only raises them. */
  'finance:hold:clear_dispute',
  'finance:settlement:import',
  'finance:reconciliation:run',
  'finance:reconciliation:read',
  'finance:reconciliation:resolve',
  'finance:payout:retry',
  /**
   * Writing off what a payee still owes after a refund made once it was paid out
   * (money-edges.md M2): one Finance person asks, a second approves.
   */
  'finance:set_off:write_off',
  /** E-invoices (adaptability.md §4.4): send a refused one again, cancel an IRN within 24 hours. */
  'finance:einvoice:manage',
  // templates (core-api)
  'templates:read',
  'templates:manage',
  'templates:publish',
  // invoices, tax reports, links and export (R1-03)
  'payments:invoice:read',
  /** Commerce issuing a seller's goods invoice and credit notes on its behalf (R1-11). */
  'payments:invoice:issue',
  'payments:link:create',
  'ledger:export',
  /** A payee's releases and payouts: its statement (docs/design/pro-app.md §4). */
  'payments:payee:read',
  /** core-api making, reading and cancelling a vendor's Pro subscription (pro-subscription.md §4). */
  'payments:subscription:manage',
  'payments:subscription:read',
  // AI gateway (R2-01): Ops see purposes and usage; admins switch them and set quotas
  'ai:read',
  'ai:manage',
  // pricing (R1)
  'pricing:read',
  'pricing:manage',
  /** Recomputing the market-rate bands now (market-rates.md §4): Ops, audited. */
  'pricing:market_rates:refresh',
  // promotions (R2-03): write and run {Brand}-funded promotions
  'promotions:manage',
  // sponsored placement (R3-05): sellers' campaigns; Ops review and suspend, Finance invoices
  'ads:read',
  'ads:manage',
  'ads:invoices:issue',
  // growth (R2-02): referrals and trade points; Ops review referrals, admins set the programme
  'growth:read',
  'growth:manage',
  /** {Brand} Certified's practical check: one member records it, another confirms (R3-09, B5). */
  'growth:certification:check',
  // vendor & seller network (R1)
  'network:read',
  'network:manage',
  /**
   * Whether a trade takes unregistered vendors (the CGST s.9(5) reading, D38): admins only, after
   * finance and compliance review it (services-and-pages.md S2).
   */
  'network:trades:classify',
  /** Comms saving an application started on WhatsApp as a draft (whatsapp-onboarding.md §4). */
  'network:drafts:write',
  /** Identity reading a vendor business's seats before an invitation (pro-subscription.md P8). */
  'network:entitlements:read',
  /** Payments reading a registered party's name and address for its e-invoice (R3-18). */
  'network:registration:read',
  // content CMS (R1-44): editing drafts, and publishing them to the site
  'content:edit',
  'content:publish',
  // crm (R1-40)
  'crm:read',
  'crm:manage',
  'crm:admin',
  // scheduling (R1)
  'scheduling:read',
  'scheduling:manage',
  'projects:read',
  'projects:manage',
  /** Naming, changing and ending a project's internal owner (projects.md §11, TP-13). */
  'projects:owners:assign',
  /**
   * Deciding a disputed milestone or quick job, and cancelling with a refund of completed work.
   * A release or such a cancel: one staff member asks, another approves (R1-52, SVC-8).
   */
  'projects:disputes:resolve',
  /** The payment plan settings and each service's default plan (milestone-plans.md L2): admins. */
  'projects:plans:configure',
  // commerce (R1-11): price lists, materials lists and orders, claims
  'commerce:read',
  'commerce:manage',
  /** Deciding a materials claim; rejecting one takes a second staff member (R1-52, SVC-8). */
  'commerce:claims:resolve',
  // logistics (R1-09): shipments, their tracking and proof, holidays and parcel defaults
  'logistics:read',
  'logistics:manage',
  // reviews (R1-15): the moderation queue
  'reviews:read',
  'reviews:moderate',
  /** Vendors' ratings of customers and both sides' ratings of the platform (R2-38). */
  'feedback:read',
  // support desk (R1-43): tickets, disputes from tickets, grievances
  'support:read',
  'support:manage',
  /**
   * Takedown orders (intermediary-takedowns.md, FG-02): court and government orders and urgent
   * complaints under the IT Rules 2021, the content removed and the reply. Reading the queue and
   * the trail; raising, removing and replying.
   */
  'takedowns:read',
  'takedowns:manage',
  // aftersales (R2-40): customers' warranties; voiding one registered in error
  'aftersales:read',
  'aftersales:manage',
  // aftersales (R2-42): the AMC plan catalogue and its prices per city
  'aftersales:plans:manage',
  // catalogue (R1)
  'catalogue:read',
  'catalogue:manage',
  /** The search indexer reading findable products from core-api (search.md §4); service only. */
  'catalogue:export',
  /** The storefront's server reporting what shoppers were shown (seller-analytics.md A3); service only. */
  'storefront:signals',
  // search (R1-06)
  /** Rebuilding the product index from the catalogue and swapping it in (search.md S3). */
  'search:rebuild',
  // documents & media (R1)
  'media:read',
  'media:process',
  'media:render',
  // communications
  'comms:send:direct',
  'comms:read',
  'comms:resend',
  'comms:routing:manage',
  'comms:suppressions:manage',
  // messaging (R1-08)
  'comms:templates:submit',
  'comms:inbox:read',
  'comms:inbox:reply',
  /** Services that read a thread's number (the CRM). */
  'comms:conversations:read',
  /** Core-api posting and reading project threads for their participants (R1-23). */
  'comms:threads:write',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const REGISTERED = new Set<string>(PERMISSIONS);

export const isPermission = (value: unknown): value is Permission =>
  typeof value === 'string' && REGISTERED.has(value);
