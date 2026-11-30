// The edition (docs/design/editions.md, FE-02): one environment switch, `PLATFORM_EDITION`, read
// once at start by every service, says which product this deployment is: the whole platform
// (`combined`), the materials business alone (`materials`) or the building-work business alone
// (`projects`). This table is the one place that says which part belongs to which product;
// services refuse what the edition leaves out and the apps hide it. An edition only hides and
// refuses: it never deletes, and every edition keeps every table (editions.md E2, E3).
// Browser-safe: the apps read the same table through core-api's public settings.
import { AppError } from './errors';

export const PLATFORM_EDITIONS = ['combined', 'materials', 'projects'] as const;
export type Edition = (typeof PLATFORM_EDITIONS)[number];

/** Unset means `materials`: this product. */
export const DEFAULT_EDITION: Edition = 'materials';

export const PRODUCTS = ['materials', 'projects'] as const;
export type Product = (typeof PRODUCTS)[number];

/**
 * Who a part belongs to: one product, the shared base (`shared`, in every edition), or a link
 * between the two (`both`, on only when both products are, editions.md §5).
 */
export type PartOwner = Product | 'shared' | 'both';

/** Every part an edition decides (editions.md §2 and §5), with its owner. */
export const EDITION_PARTS = {
  // Apps and services that run only with one product (§2.1).
  'app.pro': 'projects',
  'app.seller': 'materials',
  'service.search': 'materials',

  // core-api's modules (§2.2): Materials.
  commerce: 'materials',
  listings: 'materials',
  logistics: 'materials',
  pos: 'materials',
  sellerapi: 'materials',
  ads: 'materials',
  rooms: 'materials',
  boards: 'materials',
  rentals: 'materials',
  // Projects.
  projects: 'projects',
  design: 'projects',
  costing: 'projects',
  plant: 'projects',
  labour: 'projects',
  permits: 'projects',
  reports: 'projects',
  toolkit: 'projects',
  scorecards: 'projects',
  feedback: 'projects',
  enquiries: 'projects',
  // The shared base.
  settings: 'shared',
  customise: 'shared',
  pricing: 'shared',
  gst: 'shared',
  media: 'shared',
  network: 'shared',
  support: 'shared',
  crm: 'shared',
  reviews: 'shared',
  privacy: 'shared',
  cities: 'shared',
  languages: 'shared',
  templates: 'shared',
  ai: 'shared',
  automations: 'shared',
  breaches: 'shared',
  takedowns: 'shared',
  providers: 'shared',
  statement: 'shared',
  scheduling: 'shared',
  // The payments client, moved out of Projects (§4.2): Commerce and Projects both use it.
  'payments-client': 'shared',
  // Split modules: shared, with their features gated below.
  catalogue: 'shared',
  financing: 'shared',
  aftersales: 'shared',
  growth: 'shared',

  // Features of the split and shared modules that belong to one product.
  'catalogue.products': 'materials',
  'catalogue.services': 'projects',
  'financing.tradeCredit': 'materials',
  'financing.invoiceDiscounting': 'materials',
  'financing.projectFinancing': 'projects',
  'financing.milestoneDiscounting': 'projects',
  'aftersales.goods': 'materials',
  'aftersales.work': 'projects',
  'aftersales.amc': 'projects',
  'growth.recommendations': 'materials',
  'growth.supplierInvites': 'materials',
  'growth.certification': 'projects',
  'pricing.promotions': 'materials',
  'pricing.tradePricing': 'materials',
  'pricing.rateCards': 'projects',
  'pricing.marketRates': 'projects',
  'network.sellers': 'materials',
  'network.pro': 'projects',

  // Links between the products (§5): on only in Combined.
  'link.installations': 'both',
  'link.boqSchedule': 'both',
  'link.boqBills': 'both',
  'link.designBoq': 'both',
  'link.siteBuying': 'both',
  'link.workingCapital': 'both',
  'link.jobMaterialCosts': 'both',
  'link.payables': 'both',
  'link.machineHireFromPro': 'both',
  'link.styleFromOrders': 'both',
  'link.projectMaterials': 'both',
  'link.priceTerm': 'both',
  'link.projectsBoardMaterials': 'both',
  'link.vendorOutsidePurchases': 'both',
} as const satisfies Record<string, PartOwner>;

export type EditionPart = keyof typeof EDITION_PARTS;
export const EDITION_PART_NAMES = Object.keys(EDITION_PARTS) as EditionPart[];

const isEdition = (value: string): value is Edition =>
  (PLATFORM_EDITIONS as readonly string[]).includes(value);

/**
 * The edition from the environment's value: unset or empty is `combined`; anything else not an
 * edition stops the service at start (E1: never a silent fallback that opens the other product).
 */
export function parseEdition(value: string | undefined): Edition {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return DEFAULT_EDITION;
  if (!isEdition(trimmed)) {
    throw new Error(`PLATFORM_EDITION must be one of ${PLATFORM_EDITIONS.join(', ')}`);
  }
  return trimmed;
}

/** Whether a product is part of this edition. */
export const productOn = (edition: Edition, product: Product): boolean =>
  edition === 'combined' || edition === product;

/** Whether a part is on in this edition: shared always, a link only in Combined. */
export function partOn(edition: Edition, part: EditionPart): boolean {
  const owner: PartOwner = EDITION_PARTS[part];
  if (owner === 'shared') return true;
  if (owner === 'both') return edition === 'combined';
  return productOn(edition, owner);
}

/** Each part's state in this edition, as the apps read it. */
export const partsOf = (edition: Edition): Record<EditionPart, boolean> =>
  Object.fromEntries(EDITION_PART_NAMES.map((p) => [p, partOn(edition, p)])) as Record<
    EditionPart,
    boolean
  >;

/** Refuses what the edition leaves out: 403 `FEATURE_OFF`, naming the part, as the mode does. */
export function assertPartOn(edition: Edition, part: EditionPart): void {
  if (partOn(edition, part)) return;
  throw new AppError('FEATURE_OFF', 403, 'This is not part of this product.', { part });
}
