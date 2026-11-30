// Prefixed ULIDs (decision S9): sortable by creation time, greppable in logs, typed by prefix.
import { monotonicFactory } from 'ulidx';
import { z } from 'zod';

/** Every id prefix in use. Add new ones here so they stay unique across services. */
export const ID_PREFIXES = [
  // platform
  'evt', 'req', 'aud', 'svc',
  // identity
  'usr', 'idn', 'otp', 'ses', 'org', 'mem', 'rol', 'stf', 'adr', 'cns',
  // payments & ledger
  'je', 'po', 'mje', 'hold', 'pi', 'pay', 'rf', 'pe', 'sr', 'rr', 'rb', 'rbd', 'smr', 'sl',
  'inv', 'pl',
  // communications and templates
  'ntf', 'dlv', 'sup', 'tpl', 'tpv', 'ccr',
  // messaging (R1-08): provider templates, conversations, their messages, push subscriptions
  'ptp', 'cnv', 'cmg', 'psb',
  // pricing (R1)
  'prr', 'rcd', 'rte',
  // documents & media (R1)
  'med',
  // vendor & seller network (R1); portfolio photos (R1-24); service-line licences (TC-06)
  'bgc', 'pfi', 'nwn', 'nlc',
  // a site's supervisor (R2-30, pro-team.md)
  'nss',
  // crew, their days, check-ins, attendance and milestone task lists (R2-31, crew-attendance.md)
  'ncr', 'pcd', 'pci', 'pat', 'ptl', 'ptk',
  // QC checks and snags (R2-35, qc-snags-handover.md)
  'pqc', 'psn',
  // stage templates (R3-20, adaptability.md §5.1): stage documents and stage entries
  'psd', 'pse',
  // enquiries (R3-22, adaptability.md §5.2): partners' offerings, enquiries and their bookings
  'eof', 'enq', 'ebk',
  // catalogue (R1)
  'cat', 'prd', 'var', 'wki', 'col', 'pkg', 'pkq',
  // scheduling (R1)
  'rsc', 'tof', 'bkg',
  // crm (R1)
  'led', 'act', 'snp',
  // projects (R1)
  'prj', 'pin', 'pqt', 'pct', 'pms', 'pcr', 'pup', 'pgc',
  // A vendor-led project workspace (vendor-workspaces.md, TV-02).
  'pws',
  // An enquiry sent to a vendor from its public profile (public-directory.md, TV-04).
  'den',
  // A workspace project's monthly billing (project-billing.md, TV-03).
  'pjb',
  // a project's internal owner, one row per assignment (TP-13, projects.md §11)
  'pow',
  // customer-requested revisions (TP-08, projects.md revision requests)
  'prv',
  // Ops' per-project commission overrides (TF-11, milestones.md §4b)
  'pco',
  // a project's inspection fee (TF-13, inspection-fees.md)
  'pif',
  // inspection reports (R2-37)
  'pir',
  // questions on quote lines (R2-39)
  'pqq',
  // quick jobs (R1-25)
  'qjb',
  // commerce: price items, materials lists, materials orders and their claims (R1-11)
  'cpi', 'mli', 'mto', 'moc',
  // offers (R1-12): sellers' locations, stock reservations and stock movements
  'slo', 'rsv', 'smv',
  // reviews (R1-15)
  'rev',
  // support desk (R1-43): tickets and their entries
  'tkt', 'ste',
  // logistics (R1-09): shipments and their tracking events
  'shp', 'trk',
  // moodboards (R1-16): customers' boards and their items
  'brd', 'bdi',
  // marketplace orders (R1-13): cart lines, checkouts and returns
  'ctl', 'chk', 'ret',
  // marketplace operations (R1-48): sellers' product proposals and Ops' order notes
  'cpr', 'onn',
  // AI gateway (R2-01): the call log
  'aic',
  // promotions (R2-03): promotions and their redemptions
  'prm', 'rdm',
  // growth (R2-02): referral codes, referrals and trade points' movements
  'rfc', 'rfl', 'gpt',
  // bank transfers (R2-22): credits to a payment's virtual account
  'btc',
  // financing (R2-18): applications to a lending partner and its disbursals
  'fin', 'fdb',
  // shared carts (R2-08)
  'shc',
  // two-way feedback (R2-38): vendors' ratings of customers, both sides' ratings of the platform
  'crt', 'plr',
  // samples (R2-10): sellers' sample offers, the cart's samples, sample fee refunds
  'smo', 'cts', 'smr',
  // RFQs for bulk quantities (R2-15): the RFQ and its sellers' bids
  'rfq', 'rfb',
  // BOQ imports (R2-16)
  'boq',
  // client boards (R2-21): a board's link to the designer's client
  'bsh',
  // trade buying extras (R2-19): scheduled reorders
  'rod',
  // style quiz (R2-13): Ops' tagged room photos
  'sti',
  // settings (R2-72): the register's values
  'cfv',
  // rule packs (R2-76)
  'cfp',
  // the definition register (R3-13): a definition item's revision
  'cfi',
  // provider instances (R3-32): a test connection's result
  'pvt',
  // configuration packages (R3-36): a package's id in its manifest; previews (R3-37); versions
  // (R3-38)
  'cpk', 'cpv', 'cvr',
  // levies (R3-15): a levy's rate per HSN or SAC code
  'tlr',
  // aftersales (R2-40): the warranty wallet
  'wty',
  // aftersales (R2-42): AMC plans and their subscriptions
  'amp',
  'amc',
  // aftersales (R2-41): service requests and claims
  'srq',
  // growth (R2-53): supplier invites and their attributions
  'sin',
  'sat',
  // listings (R2-52): the jargon dictionary and the listing checks' flags
  'ljg', 'lfl',
  // seller POS (R2-50): tablets, number blocks, counter bills and their returns
  'pdv', 'pnb', 'pbl', 'pbr',
  // room visualiser (R2-11): preset room scenes and product textures
  'vsc', 'ptx',
  // projects (R2-32): AI quote drafts
  'pqd',
  // seller API (R2-51): API keys (Identity), webhook endpoints and deliveries, Tally imports
  'sak', 'whe', 'whd', 'tim',
  // the off-platform toolkit (R2-33): clients, quotes, invoices, payment links and receipts
  'tkc', 'tkq', 'tki', 'tkl', 'tkp',
  // data rights (R2-64): a person's export or erasure request
  'dsr',
  // bank escrow (R2-66): project accounts, credits, the platform's shares, statements and lines
  'eba', 'ebc', 'eps', 'ebs', 'ebl',
  // WhatsApp onboarding (R2-62): Comms' conversational flows, core-api's application drafts
  'wfl', 'obd',
  'cta', 'cck', 'cbg',
  // own-photo visualiser (R3-04): a customer's own room photos, marked and saved to boards
  'orm',
  // supply chain (R3-10): brands, their authorisations, distributors' B2B price lists
  'brn', 'bau', 'bpl',
  // the Pro subscription (R3-07): Network's record of a business's plan; Payments' plans,
  // subscriptions and charges (billing plans bbp: bpl is the B2B price lists)
  'nps', 'bbp', 'bsu', 'bch',
  // sponsored placement (R3-05): campaigns, bids, clicks and statements (core-api); ad invoices
  // and their recoveries from payouts (payments)
  'adc', 'adb', 'adk', 'adi', 'adv', 'adx',
  // approval policies (R3-26): an approval's instance, its steps, and staff's delegations
  'apr', 'aps', 'apd',
  // automations (R3-28): a rule's run, Ops' task, an outbound call (webhook or notification)
  'aru', 'otk', 'awd',
  // vendor scorecards (TP-16, vendor-scorecards.md): a month's snapshot, an exclusion
  'vss', 'vsx',
  // custom fields (TP-20, adaptability.md §6.1.3): an answer kept with its revision and history
  'cfa',
  // a business's written authority for the platform to issue its tax invoices (TC-08)
  'nia',
  // an offer's price history (TC-01, consumer-protection-2026.md CP6)
  'cop',
  // a BOQ row's correction, kept with its before and after (TD-02, boq.md B7)
  'bqc',
  // an organisation's procurement context: a site or job it buys for (TD-02, purchasing.md P2)
  'pcx',
  // need-by schedules (TD-23, need-by.md): a date's change kept with why, an alert to the business
  'nbc', 'sca',
  // a business's saved purchase, handed from a preparer to one who places it (TD-04, purchasing.md P7)
  'spu',
  // a request to approve a business's purchase before it is placed (TD-05, purchasing.md P10)
  'pap',
  // a business's purchase order: the buyer's numbered record over a seller order (TD-06, purchasing.md §9)
  'cpo',
  // supplier fulfilment (TD-09, supplier-fulfilment.md): an order exception Ops own, a later extra charge
  'oex', 'oxc',
  // goods receiving (TD-10, goods-receiving.md): a part of an order sent, a receipt, an inspection, a specification approval
  'odp', 'grn', 'gri', 'spe',
  // a business's own supplier, a rate agreement with it, a call-off against it (TD-27, rate-agreements.md)
  'csl', 'rag', 'cof',
  // a business's budget for a site or a category under it, a request to spend over one (TD-14, purchasing.md §10)
  'bdg', 'bos',
  // a handover of goods, delivered or collected, with its proof (TD-19, handover.md H1)
  'hov',
  // what a supplier owes back for a return refunded after it was paid (TD-12, payment-visibility.md Y8)
  'prc',
  // a business's site stock (TD-26, site-inventory.md): a balance, a movement, a transfer between its sites
  'ssb', 'ssm', 'sst',
  // invoice matching (TD-15, invoice-matching.md): a supplier's document, an AI reading of one, an override
  'sdc', 'dex', 'mov',
  // a branch stock transfer between a supplier's own addresses (TD-21, branch-transfers.md B4)
  'sxf',
  // a shared trip: one vehicle for several suppliers' consignments to one site (TD-24, shared-transport.md S11)
  'trp',
  // a seller's price ladder for one product or brand (TD-28, price-levels.md L1)
  'plv',
  // supplier statements (TD-18, supplier-statements.md): an account entry, a performance correction
  'sae', 'pfc',
  // a draft purchase started from restock suggestions (TD-22, restock-suggestions.md R8)
  'rsd',
  // a buyer's approved substitution of a BOQ row's product (TD-20, grounded-assistance.md §4)
  'bsb',
  // supplier-funded buyer credit (TD-17, supplier-credit.md §3): an account, an entry for an order
  // placed on it, a payment the supplier recorded, an over-limit approval; a movement of its
  // credit book (supplier-credit.md §12)
  'cca', 'cce', 'ccp', 'cco', 'ccm',
  // a line a person confirmed into their cart from a voice draft (TD-25, voice-support.md §4)
  'vcf',
  // a contracted project's schedule: a task, a dependency, a materials row a task needs, a baseline; an engineering record (TX-03, project-schedule.md)
  'pst', 'psl', 'psx', 'sbl', 'per',
  // Delay terms and hold-ups (delay-terms.md, FN TP-01).
  'pdt', 'pdu',
  // workers' wage payouts (wage-payouts.md, FN TP-04): a beneficiary, a payout, a wage slip, an
  // advance against wages and a line's recovery of it
  'wbn', 'wpo', 'lws', 'lad', 'lar',
  // design and architecture (TX-01, design-architecture.md §2): a portfolio item, an engagement, a
  // brief, a deliverable, a version, a fee milestone, a quantity schedule, a hand-off
  'dpf', 'dgn', 'dbr', 'ddv', 'dvn', 'dfe', 'dqt', 'dho',
  // a designer's reviewer seat on a build project and its note (TP-03, design-fees-escrow.md §2)
  'drv', 'drn',
  // equipment rental (TX-06, equipment-rental.md §2): a machine, an owner's block, a booking, a handover or return, a dispute
  'rqe', 'rqk', 'rqb', 'rqr', 'rqd',
  // labour hiring (TX-04, labour-hiring.md): a profile, a need, a hire, a wage run and its line
  'lpf', 'lnd', 'lhr', 'lwr', 'lwl',
  // building permits (TX-02, permits.md §2): a checklist, a permit, a document it needs, a file attached, a fee recorded
  'pmc', 'pmi', 'pmd', 'pmx', 'pmf',
  // lender financing (TX-05, lender-financing.md §2): a consent to share with a lender, an invoice discounting request
  'fcn', 'fir',
  // a buyer's ask to change how a placed order comes, decided by its supplier (TD-30, buyer-transport.md T14)
  'tcr',
  // an independent assessment of a disputed milestone (TP-05, dispute-assessment.md §3)
  'pda',
  // a seller's test certificate on an order, a buyer-side check of one (TP-06, material-proof.md P1, P5)
  'mtc', 'mcc',
  // a person's price watch, its alert, a project's price-variation term (TP-07, price-watch.md §2)
  'pwt', 'pwa', 'ppt',
  // a handover's defect-liability holdback, its id the milestone's ULID (FN TP-08, defect-holdback.md §3)
  'pdh',
  // a takedown order and the content it names (FG-02, intermediary-takedowns.md §3)
  'tdo', 'tdt',
  // a labour contractor's licence under the OSH Code 2020 (FG-08, contract-labour.md §3)
  'lcl',
  // a seller order's price increase after it was invoiced, paid and debit-noted (FG-05, gst-documents.md §3)
  'odn',
  // a part's delivery challan (FG-14, own-delivery.md C1)
  'dch',
  // a personal-data breach, a step taken on it, a notice given (FG-07, dpdp-loose-ends.md §3)
  'pdb', 'pds', 'pdn',
  // a business's withdrawal of its invoicing authority; a supplier's declared turnover band (FG-06, seller-invoicing.md)
  'nir', 'ned',
  // a refund after payout set off against the payee, a recovery of it from a release; an order's
  // part release in Commerce (FG-12, money-edges.md M1, M2)
  'sof', 'sor', 'opr',
  // a seller's brand-authorisation letter, a buyer's missing-product request (FG-13, buyer-extras.md §3)
  'blt', 'mpq',
  // a crew member's check-in or check-out mark of a day, and its day's adjustment (FG-27, attendance-detail.md §3)
  'pam', 'paj',
  // an item-rate contract, its items, measurements, variations, RA bills and recorded payments (FG-20, running-bills.md §3)
  'pic', 'pit', 'pmb', 'pvo', 'prb', 'prp',
  // a subcontract work order, its items, measurements, bills, back-charges and recorded payments (FG-22, subcontracts.md §3)
  'pwo', 'pwi', 'pwm', 'pwb', 'pwc', 'pwp',
  // off-platform purchases: an outside supplier, its order, a receipt, a match override, a payment
  // recorded (FG-23, off-platform-purchases.md §3)
  'osp', 'opo', 'ogr', 'omo', 'opy',
  // a project's drawing, its revision, a transmittal, an RFI (FG-24, drawings-rfis.md §2)
  'pdw', 'pdr', 'ptm', 'rfi',
  // a site's safety incident, toolbox talk, safety check, permit to work (FG-25, site-safety.md §2)
  'psi', 'ptt', 'psk', 'pwp',
  // job costing: a budget version, its line, a manual cost, an estimate to complete (FG-21,
  // job-costing.md §3)
  'jcb', 'jcl', 'jco', 'jce',
  // owned plant: a machine, its deployment, a day's hours, a fuel or maintenance cost (FG-26,
  // owned-plant.md §3)
  'plm', 'pld', 'plh', 'plc',
  // GSTR-2B reconciliation: an import, a follow-up (FG-29, gstr2b-reconciliation.md §3)
  'gbi', 'gbf',
] as const; // prettier-ignore

export type IdPrefix = (typeof ID_PREFIXES)[number];
export type Id<P extends IdPrefix> = `${P}_${string}`;

const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const nextUlid = monotonicFactory();
const patterns = new Map<IdPrefix, RegExp>();

const patternFor = (prefix: IdPrefix): RegExp => {
  let pattern = patterns.get(prefix);
  if (!pattern) {
    pattern = new RegExp(`^${prefix}_${ULID}$`);
    patterns.set(prefix, pattern);
  }
  return pattern;
};

export function newId<P extends IdPrefix>(prefix: P): Id<P> {
  return `${prefix}_${nextUlid()}`;
}

export function isId<P extends IdPrefix>(prefix: P, value: unknown): value is Id<P> {
  return typeof value === 'string' && patternFor(prefix).test(value);
}

export function idSchema<P extends IdPrefix>(prefix: P): z.ZodType<Id<P>> {
  return z.string().regex(patternFor(prefix), `expected a ${prefix}_ id`) as z.ZodType<Id<P>>;
}
