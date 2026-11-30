// The feature catalogue (docs/design/platform-mode.md §6, TP-00): every optional feature this
// release offers, one typed line each. The switch is the setting named (its default per mode, and
// whether a business may have its own value, come from the setting); `assertCatalogue` checks the
// list against the registry at boot. A new feature adds its `<module>.<feature>.enabled` setting
// to its module and one line here; a money or contract term adds `reviewFirst: true` and ships off.
import { EDITION_PARTS, type PartOwner, type Product } from '@platform/kernel';
import { defineFeature, type FeatureEntry } from './modules/settings';

const BOTH = ['saas', 'company'] as const;
const MARKET = ['saas'] as const;

export const FEATURE_CATALOGUE: readonly FeatureEntry[] = [
  // Materials: buying, receiving and paying (the storefront and Seller Hub, both modes).
  defineFeature('commerce.purchase_orders.enabled', {
    does: 'Business buyers raise numbered purchase orders for their purchases.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.matching.enabled', {
    does: 'Supplier invoices are matched against the purchase order and what was received before payout.',
    suits: BOTH,
    gate: 'materialsMarketplace',
    dependsOn: ['commerce.purchase_orders.enabled'],
  }),
  defineFeature('commerce.rate_agreements.enabled', {
    does: 'A business agrees rates with a supplier for a period and calls off against them.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.specs.enabled', {
    does: 'A business approves a sample or specification before the bulk of an order ships.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.site_stock.enabled', {
    does: 'Goods accepted at a site are counted into that site’s stock.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  // FG-23 (off-platform-purchases.md): purchases from suppliers outside the platform.
  defineFeature('commerce.outside_purchases.enabled', {
    does: 'A business records its purchases from suppliers outside the platform: orders, receipts, invoices and payments.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  // FG-29 (gstr2b-reconciliation.md): a business's GSTR-2B against its purchase invoices.
  defineFeature('commerce.gstr2b.enabled', {
    does: 'A business imports its GSTR-2B and sees which purchase invoices the GST portal lists, which differ and which are missing.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.substitutions.enabled', {
    does: 'Bill-of-quantities rows are offered equivalent substitutes.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.freight.unloading.enabled', {
    does: 'The platform’s carrier offers unloading at the site, priced by floor.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.shared_transport.enabled', {
    does: 'Nearby orders share one truck on a planned trip (pilot).',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.transport_choice.enabled', {
    does: 'At checkout the buyer chooses the seller’s delivery, a courier or a truck by type.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.price_levels.enabled', {
    does: 'Sellers set price levels by quantity ordered and by the buyer’s spend with them.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.boq_ranking.enabled', {
    does: 'A buyer ranks every seller for every line of a BOQ and carts the choice, without an RFQ.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.material_proof.enabled', {
    does: 'Sellers attach test certificates to orders, buyers record their checks, search shows authorised sellers and the project home lists the materials used.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.price_watch.enabled', {
    does: 'A product’s weekly price index from the platform’s own orders, with price watches and alerts.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.price_variation.enabled', {
    does: 'A contracted project may carry a price-variation term on named lines, with a band; the variation is shown to both sides.',
    suits: BOTH,
    dependsOn: ['commerce.price_watch.enabled'],
    reviewFirst: true,
  }),
  defineFeature('commerce.checkout.bank_transfer.enabled', {
    does: 'Material orders above a floor may be paid by bank transfer.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.checkout.deposit.enabled', {
    does: 'A buyer pays a deposit at checkout and the rest before dispatch.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.supplier_credit.enabled', {
    does: 'Suppliers sell to approved buyers on credit terms through the platform.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.statements.enabled', {
    does: 'Suppliers read their account statement with the platform.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.performance.enabled', {
    does: 'Suppliers’ on-time, fill-rate and return figures are worked out from their orders.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.distribution.enabled', {
    does: 'Suppliers read sales by branch, repeat buyers, discounts and slow stock.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.restock.enabled', {
    does: 'Suppliers see restock suggestions and keep draft purchases.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('commerce.transfers.enabled', {
    does: 'Suppliers move stock between their own pickup addresses.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('catalogue.search_draft.enabled', {
    does: 'A shopper’s sentence is drafted by AI into catalogue filters.',
    suits: BOTH,
    gate: 'materialsMarketplace',
  }),
  defineFeature('financing.invoice_discounting.enabled', {
    does: 'A supplier offers its invoices to the lending partner for early payment.',
    suits: MARKET,
    reviewFirst: true,
  }),
  defineFeature('financing.milestone_discounting.enabled', {
    does: 'A contractor offers a completed, funded milestone awaiting approval to the lending partner for an advance.',
    suits: BOTH,
    reviewFirst: true,
  }),
  // Projects and the people who build them.
  defineFeature('projects.workspaces.enabled', {
    does: 'A vendor starts a project for a client it brought, invites the client and runs it in the workspace.',
    suits: BOTH,
    gate: 'vendorWorkspaces',
  }),
  defineFeature('network.directory.enabled', {
    does: 'Verified vendors’ profiles are listed in a public directory, and a profile’s enquiries go to its vendor.',
    suits: MARKET,
    gate: 'publicDirectory',
  }),
  defineFeature('projects.billing.enabled', {
    does: 'A vendor pays a monthly fee per active workspace project, by how the project came, up to a cap.',
    suits: MARKET,
    gate: 'projectBilling',
    dependsOn: ['projects.workspaces.enabled'],
  }),
  defineFeature('pricing.fair_price_band.enabled', {
    does: 'Customers comparing quotes see the typical market range beside each quoted line.',
    suits: BOTH,
  }),
  defineFeature('projects.dispute_assessment.enabled', {
    does: 'Ops order an independent site assessment of a disputed milestone before deciding it.',
    suits: BOTH,
  }),
  defineFeature('projects.defect_holdback.enabled', {
    does: 'A share of the contract is held from the handover payment for a period after handover, released to the vendor unless a warranty claim is open.',
    suits: BOTH,
    reviewFirst: true,
  }),
  defineFeature('projects.running_bills.enabled', {
    does: 'A business bills a project by measured quantity: a schedule of items, a measurement book the client approves, and running-account bills with retention, advance recovery and deductions.',
    suits: BOTH,
    reviewFirst: true,
  }),
  defineFeature('projects.subcontracts.enabled', {
    does: 'A contractor gives part of a project to another business or an outside petty contractor under a work order, measures and bills it with retention, advance recovery, back-charges and recorded TDS, and records what it pays.',
    suits: BOTH,
    reviewFirst: true,
  }),
  // FG-21 (job-costing.md): a contractor's budget, costs, margin and cash flow per project.
  defineFeature('costing.job_costing.enabled', {
    does: 'A contractor keeps a budget per project and reads its committed and actual cost by head, billed and received revenue, margin and a cash-flow forecast.',
    suits: BOTH,
  }),
  // FG-26 (owned-plant.md): a contractor's own machines, charged to its jobs at an internal rate.
  defineFeature('plant.register.enabled', {
    does: 'A contractor keeps its own machines, where each is deployed, its hours, fuel and maintenance, and job costing charges its jobs at an internal rate.',
    suits: BOTH,
  }),
  // FG-28 (contractor-reports.md): WIP, receivables and payables by age, labour productivity.
  defineFeature('reports.contractor.enabled', {
    does: 'A contractor reads work in progress with over- and under-billing, receivables and payables by age, and labour productivity, each with a CSV.',
    suits: BOTH,
    dependsOn: ['costing.job_costing.enabled'],
  }),
  defineFeature('projects.schedule.enabled', {
    does: 'A business plans its contracted projects with a schedule and tracks slip.',
    suits: BOTH,
  }),
  defineFeature('projects.delay_alerts.enabled', {
    does: 'The customer and the business are told when a project’s forecast slips past a threshold.',
    suits: BOTH,
    dependsOn: ['projects.schedule.enabled'],
  }),
  defineFeature('projects.delay_terms.enabled', {
    does: 'A business agrees a completion date with a weekly delay credit paid from the handover’s hold.',
    suits: BOTH,
    reviewFirst: true,
  }),
  defineFeature('projects.engineering.enabled', {
    does: 'A business keeps engineering records (drawings, checks, sign-offs) on its projects.',
    suits: BOTH,
  }),
  defineFeature('permits.checklist.enabled', {
    does: 'A business keeps the permit checklist for its building work.',
    suits: BOTH,
  }),
  defineFeature('design.work.enabled', {
    does: 'Designer businesses list a portfolio, are asked for design work and share versions.',
    suits: BOTH,
  }),
  defineFeature('design.fees.escrow.enabled', {
    does: 'Design fees are paid into escrow; working files open once a fee is funded.',
    suits: BOTH,
    dependsOn: ['design.work.enabled'],
    reviewFirst: true,
  }),
  defineFeature('design.reviewers.enabled', {
    does: 'A customer invites their designer to read the build project and note what is not as drawn.',
    suits: BOTH,
    dependsOn: ['design.work.enabled'],
  }),
  defineFeature('rentals.hire.enabled', {
    does: 'Equipment is listed and hired by the day, with deposits and returns.',
    suits: BOTH,
  }),
  defineFeature('labour.hiring.enabled', {
    does: 'A business keeps labour profiles, posts needs, hires and runs wages.',
    suits: BOTH,
  }),
  defineFeature('labour.worker_terms.enabled', {
    does: 'The worker-side terms (advances, deductions, notice) are in force.',
    suits: BOTH,
    dependsOn: ['labour.hiring.enabled'],
    reviewFirst: true,
  }),
  defineFeature('labour.wage_payouts.enabled', {
    does: 'Workers are paid their wages to their bank account or UPI from the business’s payout account.',
    suits: BOTH,
    dependsOn: ['labour.hiring.enabled'],
    reviewFirst: true,
  }),
  defineFeature('labour.wage_slips.enabled', {
    does: 'Workers get a wage slip by SMS or WhatsApp in their language.',
    suits: BOTH,
    dependsOn: ['labour.hiring.enabled'],
  }),
  // FG-10 (handoff-notifications.md H2): a worker hired is told where and when.
  defineFeature('labour.hire_notices.enabled', {
    does: 'A worker hired from the roster is told the site, dates and day rate in their language.',
    suits: BOTH,
    dependsOn: ['labour.hiring.enabled'],
  }),
  defineFeature('labour.advances.enabled', {
    does: 'A business records advances given to workers and recovers them from later wages.',
    suits: BOTH,
    dependsOn: ['labour.hiring.enabled'],
    reviewFirst: true,
  }),
  defineFeature('reviews.replies.enabled', {
    does: 'Vendors reply publicly to their reviews.',
    suits: BOTH,
  }),
];

/**
 * The catalogue less the features of a product this build leaves out (a product cut, FE-06): their
 * switches went with that product's modules. A feature's product is its module's (`EDITION_PARTS`,
 * by the key's first word); a dependency on a feature left out is dropped with it.
 */
export function builtCatalogue(
  entries: readonly FeatureEntry[],
  built: Readonly<Record<Product, boolean>>,
): FeatureEntry[] {
  const inBuild = (key: string) => {
    const owner = (EDITION_PARTS as Record<string, PartOwner>)[key.split('.')[0] ?? ''];
    return owner === 'materials' || owner === 'projects' ? built[owner] : true;
  };
  return entries
    .filter((e) => inBuild(e.key))
    .map((e) => (e.dependsOn ? { ...e, dependsOn: e.dependsOn.filter(inBuild) } : e));
}
