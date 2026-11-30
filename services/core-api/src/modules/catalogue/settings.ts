// Catalogue's settings (docs/design/configuration.md): how many products a smart collection may
// show (recommendations.md RC5), with the design's 4–48 as the defaults.
import { boolean, defineSetting, enumOf, int, recordsOf, text } from '../settings';
import {
  MAX_WARRANTY_MONTHS,
  PAGE_FAQS_CEILING,
  PAGE_HIGHLIGHTS_CEILING,
  PAGE_IMAGES_CEILING,
  PAGE_STEPS_CEILING,
  PROPOSAL_PHOTOS_CEILING,
  WARRANTY_MONTHS_CEILING,
} from './rules';

const COMMON = {
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: false,
  group: 'Storefront › Collections',
} as const;

export const SMART_LIMIT_MIN = defineSetting({
  ...COMMON,
  key: 'catalogue.collections.smart_limit_min',
  default: 4,
  label: 'Smart collection: fewest products',
  help: 'The smallest limit a smart collection’s rule may set; rules already saved keep theirs.',
});

export const SMART_LIMIT_MAX = defineSetting({
  ...COMMON,
  key: 'catalogue.collections.smart_limit_max',
  default: 48,
  label: 'Smart collection: most products',
  help: 'The largest limit a smart collection’s rule may set; rules already saved keep theirs.',
});

// S3 (R2-74): placed collections, proposals' photos, the listing quality score's two thresholds and
// a package quote's price hold. A product's shape limits (attributes, options, images, variants,
// depth) stay code: they are the API's hard bounds, and a lower one would strand saved products. The
// net-quantity and work units stay code too: their codes are stored on products and quotes.
const limit = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: false,
} as const;

export const MAX_PLACED = defineSetting({
  ...limit,
  key: 'storefront.collections.max_placed',
  type: int({ min: 0, max: 10 }),
  unit: 'count',
  default: 3,
  group: 'Storefront › Collections',
  label: 'Collections on a category page',
  help: 'The most published collections a category page shows.',
});

export const PROPOSAL_PHOTOS = defineSetting({
  ...limit,
  key: 'catalogue.proposals.max_photos',
  type: int({ min: 0, max: PROPOSAL_PHOTOS_CEILING }),
  unit: 'count',
  default: 8,
  // Seller Hub's proposal form shows the limit in force.
  public: true,
  group: 'Catalogue › Proposals',
  label: 'Photos on a seller’s proposal',
  help: `The most photos a seller adds to a product proposal; at most ${PROPOSAL_PHOTOS_CEILING}.`,
});

export const QUALITY_DESCRIPTION = defineSetting({
  ...limit,
  key: 'catalogue.quality.min_description_chars',
  type: int({ min: 0, max: 2000 }),
  unit: 'count',
  default: 120,
  public: true,
  group: 'Catalogue › Listing quality',
  label: 'A good description has at least (characters)',
  help: 'Shorter descriptions lose points on the listing quality score Ops and sellers see.',
});

export const QUALITY_IMAGES = defineSetting({
  ...limit,
  key: 'catalogue.quality.good_image_count',
  type: int({ min: 1, max: 12 }),
  unit: 'count',
  default: 3,
  public: true,
  group: 'Catalogue › Listing quality',
  label: 'A good listing has photos',
  help: 'Fewer photos lose points on the listing quality score.',
});

/** packages.md: a package quote holds its price this long; a quote keeps the end it was made with. */
export const PACKAGE_QUOTE_DAYS = defineSetting({
  kind: 'commercial',
  timing: 'dated',
  approval: 'two',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: true,
  key: 'catalogue.packages.quote_valid_days',
  type: int({ min: 1, max: 90 }),
  unit: 'days',
  default: 15,
  group: 'Catalogue › Packages',
  label: 'A package quote holds its price',
  help: 'Days a customer’s package quote keeps its price.',
});

/**
 * adaptability.md §7 (D-ADAPT-13): the longest warranty a product or service may carry, and a
 * service page's parts. The database holds up to the ceilings; these are the company's limits,
 * shipped at the old bounds. A product or page already saved keeps what it has.
 */
export const WARRANTY_MAX_MONTHS = defineSetting({
  ...limit,
  key: 'catalogue.warranty.max_months',
  type: int({ min: 1, max: WARRANTY_MONTHS_CEILING }),
  unit: 'count',
  default: MAX_WARRANTY_MONTHS,
  group: 'Catalogue › Warranties',
  label: 'Longest warranty (months)',
  help: `The most months a product's or service's warranty may run; at most ${WARRANTY_MONTHS_CEILING}.`,
});

const page = { ...limit, unit: 'count', group: 'Catalogue › Service pages' } as const;

export const PAGE_MAX_IMAGES = defineSetting({
  ...page,
  key: 'catalogue.pages.max_images',
  type: int({ min: 0, max: PAGE_IMAGES_CEILING }),
  default: 6,
  label: 'Images on a service page',
  help: `The most images a service page shows; at most ${PAGE_IMAGES_CEILING}.`,
});

export const PAGE_MAX_HIGHLIGHTS = defineSetting({
  ...page,
  key: 'catalogue.pages.max_highlights',
  type: int({ min: 0, max: PAGE_HIGHLIGHTS_CEILING }),
  default: 8,
  label: 'Highlights on a service page',
  help: `The most highlights a service page lists; at most ${PAGE_HIGHLIGHTS_CEILING}.`,
});

export const PAGE_MAX_STEPS = defineSetting({
  ...page,
  key: 'catalogue.pages.max_steps',
  type: int({ min: 0, max: PAGE_STEPS_CEILING }),
  default: 8,
  label: 'Steps on a service page',
  help: `The most "how it works" steps a service page lists; at most ${PAGE_STEPS_CEILING}.`,
});

export const PAGE_MAX_FAQS = defineSetting({
  ...page,
  key: 'catalogue.pages.max_faqs',
  type: int({ min: 0, max: PAGE_FAQS_CEILING }),
  default: 20,
  label: 'Questions on a service page',
  help: `The most questions and answers a service page carries; at most ${PAGE_FAQS_CEILING}.`,
});

/** TD-20 (grounded-assistance.md §3.4): search filters drafted from a sentence. */
const searchDraft = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: false,
  group: 'Storefront › Search',
} as const;

export const SEARCH_DRAFT_ENABLED = defineSetting({
  ...searchDraft,
  key: 'catalogue.search_draft.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  label: 'Draft search filters from a sentence',
  // Owner to confirm the default.
  help: 'On: a signed-in shopper may have a sentence drafted by AI into filters the catalogue has, shown for them to apply. Off: the search box and filters alone.',
});

export const SEARCH_DRAFT_CATEGORIES = defineSetting({
  ...searchDraft,
  key: 'catalogue.search_draft.max_categories',
  type: int({ min: 1, max: 300 }),
  unit: 'count',
  default: 80,
  label: 'Categories a search draft may choose from',
  // Owner to confirm the default.
  help: 'The live categories shown to the AI, in the storefront’s order, with their filters.',
});

export const SEARCH_DRAFT_BRANDS = defineSetting({
  ...searchDraft,
  key: 'catalogue.search_draft.max_brands',
  type: int({ min: 0, max: 300 }),
  unit: 'count',
  default: 60,
  label: 'Brands a search draft may choose from',
  // Owner to confirm the default.
  help: 'The brands with the most products on sale.',
});

export const SEARCH_DRAFTS_PER_HOUR = defineSetting({
  ...searchDraft,
  key: 'catalogue.search_draft.per_hour',
  type: int({ min: 1, max: 1_000 }),
  unit: 'count',
  default: 30,
  label: 'Search drafts one person may ask for an hour',
  // Owner to confirm the default.
  help: 'The day’s drafts per person are the purpose’s quota at the AI gateway.',
});

/**
 * FG-04 (bis-rera-listings.md): the categories under a BIS Quality Control Order, by slug. A product
 * in one of them, or below it, is active only with a BIS licence or registration number of the
 * Order's scheme, in force (I4), and a seller's proposal in one carries it. A category's own scheme
 * (set by Ops on the category) wins. An engineering reading of the Orders in force, not legal
 * advice: CA/lawyer to confirm the list, the standards and the schemes.
 */
export const BIS_QCO_CATEGORIES_DEFAULT = [
  {
    slug: 'cement',
    scheme: 'licence',
    standard: 'IS 269',
    order: 'Cement (Quality Control) Order, 2003',
  },
  {
    slug: 'steel-bars',
    scheme: 'licence',
    standard: 'IS 1786',
    order: 'Steel and Steel Products (Quality Control) Order',
  },
  {
    slug: 'structural-steel',
    scheme: 'licence',
    standard: 'IS 2062',
    order: 'Steel and Steel Products (Quality Control) Order',
  },
  {
    slug: 'wires-cables',
    scheme: 'licence',
    standard: 'IS 694',
    order:
      'Electrical Wires, Cables, Appliances and Protection Devices and Accessories (Quality Control) Order, 2003',
  },
  {
    slug: 'switches',
    scheme: 'licence',
    standard: 'IS 3854',
    order:
      'Electrical Wires, Cables, Appliances and Protection Devices and Accessories (Quality Control) Order, 2003',
  },
  {
    slug: 'plywood-boards',
    scheme: 'licence',
    standard: 'IS 303',
    order: 'Plywood and Wooden Flush Door Shutters (Quality Control) Order',
  },
  {
    slug: 'lighting',
    scheme: 'registration',
    standard: 'IS 16102',
    order: 'Electronics and IT Goods (Requirements for Compulsory Registration) Order, 2012',
  },
] as const;

export const BIS_QCO_CATEGORIES = defineSetting({
  key: 'catalogue.bis.qco_categories',
  type: recordsOf(
    [
      { name: 'slug', type: text(60, '^[a-z0-9]+(-[a-z0-9]+)*$') },
      { name: 'scheme', type: enumOf(['licence', 'registration']) },
      { name: 'standard', type: text(40, '^IS(/IEC)? [0-9][0-9A-Za-z ():/-]{0,34}$') },
      { name: 'order', type: text(160, '^[^<>\n]+$') },
    ],
    { unique: ['slug'], maxItems: 100 },
  ),
  unit: 'text',
  default: BIS_QCO_CATEGORIES_DEFAULT,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: false,
  group: 'Catalogue › BIS',
  label: 'Categories under a BIS Quality Control Order',
  help: 'Each category (by its slug, and every category below it) whose goods need the BIS mark: the scheme (an ISI licence CM/L-…, or a CRS registration R-…), the Indian Standard shown on the product page, and the Order. A product in one is published only with a number of that scheme still in force, and a seller’s proposal in one gives it. A scheme set on the category itself wins. As shipped: cement, steel bars, structural steel, wires and cables, switches, plywood and boards, LED lighting. CA/lawyer to confirm.',
});

/** FG-13 (buyer-extras.md DL11): the open missing-product requests a person may have. */
export const PRODUCT_REQUESTS_OPEN = defineSetting({
  ...COMMON,
  key: 'catalogue.product_requests.max_open',
  default: 10,
  group: 'Catalogue › Product requests',
  label: 'Open product requests a person may have',
  help: 'How many requests to add a missing product one person may have waiting for Ops.',
});

export const catalogueSettings = [
  SMART_LIMIT_MIN,
  SMART_LIMIT_MAX,
  MAX_PLACED,
  PROPOSAL_PHOTOS,
  QUALITY_DESCRIPTION,
  QUALITY_IMAGES,
  PACKAGE_QUOTE_DAYS,
  WARRANTY_MAX_MONTHS,
  PAGE_MAX_IMAGES,
  PAGE_MAX_HIGHLIGHTS,
  PAGE_MAX_STEPS,
  PAGE_MAX_FAQS,
  SEARCH_DRAFT_ENABLED,
  SEARCH_DRAFT_CATEGORIES,
  SEARCH_DRAFT_BRANDS,
  SEARCH_DRAFTS_PER_HOUR,
  BIS_QCO_CATEGORIES,
  PRODUCT_REQUESTS_OPEN,
] as const;
