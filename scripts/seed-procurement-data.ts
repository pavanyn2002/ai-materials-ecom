// What `pnpm seed:procurement` makes (scripts/seed-procurement.ts): TEST DATA for a developer's
// stack, never a real business's. Construction materials with believable Bengaluru prices, three
// buying businesses with their sites and people, six suppliers with their own lead times, and a
// plan of orders spread over the last four months that ends in every state an order reaches.
// Every name carries "(TEST)", every email is at example.com (reserved, RFC 2606), every PAN and
// GSTIN is made up. Made from a seed number, so every run plans the same orders. Pure: no I/O.
//
// Units: the platform sells in GST unit codes (`PRICE_UNITS` in commerce/rules.ts) and has none
// for a tonne, a cubic foot or a cubic metre. So steel is priced per kg (1 MT = 1,000 kg), cement
// per bag, blocks and bricks each, and sand, aggregate and ready-mix as `NOS` where one unit is
// the measure its title names ("M-sand, 1 cft"). Quantities are whole numbers of those.

/** The default seed number: the same plan on every run. */
export const SEED = 20_261_211;
/** What marks a checkout as the seed's: its project label, `TEST seed 017` (also its rerun key). */
export const LABEL_PREFIX = 'TEST seed';
export const labelOf = (n: number) => `${LABEL_PREFIX} ${String(n).padStart(3, '0')}`;
export const TEST = '(TEST)';
export const CITY = 'Bengaluru';
export const STATE = 'KA';
/** How far back the oldest order is placed. */
export const HISTORY_DAYS = 120;

/**
 * Why the seed must not run here, or null. It runs only on a developer's stack: refused when
 * `NODE_ENV` or `APP_ENV` says production or staging, when any service or the database is not
 * on this machine, or when a name in a URL looks like production.
 */
export function seedRefusal(
  env: { NODE_ENV?: string | undefined; APP_ENV?: string | undefined },
  urls: readonly string[],
): string | null {
  if (env.NODE_ENV && !['development', 'test'].includes(env.NODE_ENV)) {
    return `NODE_ENV=${env.NODE_ENV}`;
  }
  if (env.APP_ENV && env.APP_ENV !== 'development') return `APP_ENV=${env.APP_ENV}`;
  for (const url of urls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return 'a service or database URL is not a URL';
    }
    // The host and the database's name only: never the credentials.
    const named = `${parsed.hostname}${parsed.pathname}`;
    if (/prod|live|amazonaws|\brds\b/i.test(named)) {
      return `${parsed.hostname} looks like a production host`;
    }
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
      return `${parsed.hostname} is not this machine`;
    }
  }
  return null;
}

/** A small deterministic generator (mulberry32, as seed-demo-data.ts): same seed, same sequence. */
export function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export type Unit = 'BAG' | 'KGS' | 'NOS';

export interface SeedCategory {
  slug: string;
  name: string;
  hsn: string;
  /** GST in basis points. Test values: the tax adviser's table is the source of truth. */
  gstBps: number;
}

export const CATEGORIES = {
  cement: { slug: 'test-cement', name: `Cement ${TEST}`, hsn: '2523', gstBps: 1800 },
  steel: { slug: 'test-tmt-steel', name: `TMT steel ${TEST}`, hsn: '7214', gstBps: 1800 },
  sand: {
    slug: 'test-sand-aggregate',
    name: `Sand and aggregate ${TEST}`,
    hsn: '2517',
    gstBps: 500,
  },
  blocks: {
    slug: 'test-blocks-bricks',
    name: `Blocks and bricks ${TEST}`,
    hsn: '6810',
    gstBps: 1200,
  },
  rmc: { slug: 'test-ready-mix', name: `Ready-mix concrete ${TEST}`, hsn: '3824', gstBps: 1800 },
} as const satisfies Record<string, SeedCategory>;
export type CategoryKey = keyof typeof CATEGORIES;

export interface SeedProduct {
  /** The product's slug and its one variant's SKU: a rerun finds it by them. */
  slug: string;
  sku: string;
  category: CategoryKey;
  title: string;
  brand: string;
  description: string;
  unit: Unit;
  /** What one unit is, in words, for the description and the order's notes. */
  measure: string;
  /** The usual price per unit before GST, in rupees. */
  rupees: number;
  /** The usual quantity of an order's line: from, to and the step between. */
  quantity: readonly [number, number, number];
}

const cement = (brand: string, grade: 'OPC 53' | 'OPC 43' | 'PPC', rupees: number): SeedProduct => {
  const key = `${brand}-${grade}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    slug: `test-cement-${key}`,
    sku: `TST-CEM-${key.toUpperCase()}`,
    category: 'cement',
    title: `${brand} ${grade} cement, 50 kg bag ${TEST}`,
    brand: `${brand} ${TEST}`,
    description: `${grade} grade cement in 50 kg bags, sold per bag. Test data.`,
    unit: 'BAG',
    measure: '50 kg bag',
    rupees,
    quantity: [100, 800, 50],
  };
};

const tmt = (grade: 'Fe500' | 'Fe500D', mm: number, rupees: number): SeedProduct => ({
  slug: `test-tmt-${grade.toLowerCase()}-${mm}mm`,
  sku: `TST-TMT-${grade.toUpperCase()}-${mm}`,
  category: 'steel',
  title: `TMT bar ${grade}, ${mm} mm, per kg ${TEST}`,
  brand: `Deccan Steel ${TEST}`,
  description: `${grade} TMT reinforcement bar, ${mm} mm, 12 m lengths. Priced per kg: 1 MT is 1,000 kg. Test data.`,
  unit: 'KGS',
  measure: 'kg (1 MT = 1,000)',
  rupees,
  quantity: [2000, 12000, 1000],
});

const loose = (
  slug: string,
  category: CategoryKey,
  title: string,
  measure: string,
  rupees: number,
  quantity: readonly [number, number, number],
): SeedProduct => ({
  slug: `test-${slug}`,
  sku: `TST-${slug.toUpperCase()}`,
  category,
  title: `${title} ${TEST}`,
  brand: `Unbranded ${TEST}`,
  description: `${title}. One unit is ${measure}. Test data.`,
  unit: 'NOS',
  measure,
  rupees,
  quantity,
});

const DIAMETERS = [8, 10, 12, 16, 20, 25, 32] as const;
const CFT = '1 cubic foot';
const MT = '1 metric tonne';
const M3 = '1 cubic metre';

/** 31 products, one variant each. Prices before GST, about what Bengaluru sites paid in 2026. */
export const PRODUCTS: readonly SeedProduct[] = [
  cement('Kaveri Shakti', 'OPC 53', 410),
  cement('Nandi Gold', 'OPC 53', 425),
  cement('Sahyadri Super', 'OPC 53', 398),
  cement('Kaveri Shakti', 'OPC 43', 385),
  cement('Nandi Gold', 'OPC 43', 392),
  cement('Kaveri Shakti', 'PPC', 365),
  cement('Sahyadri Super', 'PPC', 358),
  // Thinner bars cost a little more a kg; Fe500D a rupee or two over Fe500.
  ...DIAMETERS.map((mm) => tmt('Fe500', mm, mm <= 10 ? 59 : mm >= 25 ? 57 : 56)),
  ...DIAMETERS.map((mm) => tmt('Fe500D', mm, mm <= 10 ? 61 : mm >= 25 ? 59 : 58)),
  loose('m-sand-cft', 'sand', 'M-sand (manufactured sand), 1 cft', CFT, 58, [500, 3000, 250]),
  loose('p-sand-cft', 'sand', 'P-sand (plastering sand), 1 cft', CFT, 66, [300, 1500, 100]),
  loose('agg-20mm-cft', 'sand', 'Aggregate 20 mm, 1 cft', CFT, 48, [500, 2500, 250]),
  loose('agg-40mm-cft', 'sand', 'Aggregate 40 mm, 1 cft', CFT, 44, [500, 2500, 250]),
  loose('agg-20mm-mt', 'sand', 'Aggregate 20 mm, 1 MT', MT, 1050, [10, 60, 5]),
  loose('agg-40mm-mt', 'sand', 'Aggregate 40 mm, 1 MT', MT, 980, [10, 60, 5]),
  loose(
    'solid-block-6in',
    'blocks',
    'Solid concrete block 400 x 200 x 150 mm',
    '1 block',
    42,
    [1000, 8000, 500],
  ),
  loose('red-brick', 'blocks', 'Red clay brick, table moulded', '1 brick', 9, [5000, 40000, 5000]),
  loose('rmc-m20', 'rmc', 'Ready-mix concrete M20, 1 m3', M3, 4950, [12, 90, 6]),
  loose('rmc-m25', 'rmc', 'Ready-mix concrete M25, 1 m3', M3, 5350, [12, 90, 6]),
];

export interface SeedSupplier {
  key: string;
  email: string;
  displayName: string;
  legalName: string;
  pan: string;
  gstin: string;
  line1: string;
  pincode: string;
  categories: readonly CategoryKey[];
  /** Days from order to delivery from its warehouse: its located offers' lead time. */
  leadDays: number;
  /** Its prices against the usual ones, in basis points (10,000 is the usual price). */
  priceBps: number;
  locationCode: string;
  accountNumber: string;
}

const supplier = (
  n: number,
  name: string,
  panLetter: string,
  address: readonly [string, string],
  categories: readonly CategoryKey[],
  leadDays: number,
  priceBps = 10_000,
): SeedSupplier => {
  const pan = `AAFC${panLetter}${String(4100 + n)}K`;
  return {
    key: `supplier-${n}`,
    email: `seed-supplier-${n}@example.com`,
    displayName: `${name} ${TEST}`,
    legalName: `${name} Private Limited ${TEST}`,
    pan,
    gstin: `29${pan}1Z5`,
    line1: address[0],
    pincode: address[1],
    categories,
    leadDays,
    priceBps,
    locationCode: `TST-S${n}`,
    accountNumber: `0009900000${String(n).padStart(2, '0')}`,
  };
};

/** Six suppliers; the sixth sells most things, dearer and slower, so RFQs get rival bids. */
export const SUPPLIERS: readonly SeedSupplier[] = [
  supplier(1, 'Sri Lakshmi Cement Agencies', 'S', ['22 Tumkur Road', '560022'], ['cement'], 1),
  supplier(
    2,
    'Deccan Steel Traders',
    'D',
    ['5 Bommasandra Industrial Area', '560099'],
    ['steel'],
    3,
  ),
  supplier(3, 'Kaveri Sand and Aggregates', 'K', ['118 Kanakapura Road', '560062'], ['sand'], 2),
  supplier(4, 'Namma Blocks and Bricks', 'N', ['9 Hoskote Main Road', '560067'], ['blocks'], 4),
  supplier(5, 'Bengaluru Readymix Concrete', 'B', ['41 Hosur Road', '560100'], ['rmc'], 1),
  supplier(
    6,
    'Universal Building Supplies',
    'U',
    ['70 Old Madras Road', '560016'],
    ['cement', 'steel', 'blocks', 'sand'],
    6,
    10_300,
  ),
];

export type BuyerRole = 'owner' | 'purchaser' | 'receiver';

export interface SeedBuyer {
  key: string;
  displayName: string;
  legalName: string;
  pan: string;
  gstin: string;
  line1: string;
  pincode: string;
  /** Its people: an owner who places purchases, and those who prepare and receive them. */
  people: readonly { email: string; role: BuyerRole }[];
  sites: readonly { name: string; line1: string; pincode: string }[];
}

const buyer = (
  n: number,
  name: string,
  panLetter: string,
  address: readonly [string, string],
  roles: readonly Exclude<BuyerRole, 'owner'>[],
  sites: readonly (readonly [string, string, string])[],
): SeedBuyer => {
  const pan = `AAFC${panLetter}${String(7300 + n)}M`;
  return {
    key: `buyer-${n}`,
    displayName: `${name} ${TEST}`,
    legalName: `${name} Private Limited ${TEST}`,
    pan,
    gstin: `29${pan}1Z5`,
    line1: address[0],
    pincode: address[1],
    people: [
      { email: `seed-buyer-${n}-owner@example.com`, role: 'owner' },
      ...roles.map((role) => ({ email: `seed-buyer-${n}-${role}@example.com`, role })),
    ],
    sites: sites.map(([site, line1, pincode]) => ({ name: `${site} ${TEST}`, line1, pincode })),
  };
};

/** Three buying businesses: none may ever see another's orders, sites or prices. */
export const BUYERS: readonly SeedBuyer[] = [
  buyer(
    1,
    'Aarohi Constructions',
    'A',
    ['14 Residency Road', '560025'],
    ['purchaser', 'receiver'],
    [
      ['Whitefield villa, block C', '3 Borewell Road, Whitefield', '560066'],
      ['HSR apartment tower', '27th Main, HSR Layout Sector 2', '560102'],
      ['Yelahanka row houses', '8 Doddaballapur Road, Yelahanka', '560064'],
    ],
  ),
  buyer(
    2,
    'Greenfield Infra Projects',
    'G',
    ['88 Outer Ring Road, Marathahalli', '560037'],
    ['purchaser', 'receiver'],
    [
      ['Sarjapur school block', '12 Sarjapur Main Road', '560035'],
      ['Hebbal office fit-out', '5 Bellary Road, Hebbal', '560024'],
      ['Kengeri warehouse', '60 Mysore Road, Kengeri', '560060'],
      ['Devanahalli plotted layout', '2 Airport Link Road, Devanahalli', '562110'],
    ],
  ),
  buyer(
    3,
    'Malnad Homes and Developers',
    'M',
    ['6 Bull Temple Road, Basavanagudi', '560004'],
    ['purchaser', 'receiver'],
    [
      ['JP Nagar duplex', '15th Cross, JP Nagar Phase 6', '560078'],
      ['Banashankari clinic', '9 Kanakapura Main Road, Banashankari', '560070'],
    ],
  ),
];

/**
 * How an order's story ends. Each names where the seed leaves the order; the seed's summary
 * counts the statuses the stack actually reached.
 * - `pending_payment`: placed, not paid. `cancelled`: placed, then cancelled before paying.
 * - `paid`: paid, waiting for the supplier. `declined`: paid, the supplier declined (refunding).
 * - `buyer_cancelled`: paid and accepted, the buyer cancelled (refunding, then refunded).
 * - `confirmed`: accepted with a promised date. `dispatched`: sent whole, on the road.
 * - `part_dispatched`: a first part sent and delivered, the rest still to come.
 * - `delivered`: delivered, not yet counted at the site.
 * - `short_receipt`: delivered and counted short: the payout disputed by receiving.
 * - `invoice_hold`: delivered and received, the supplier's own invoice bills more than was
 *   ordered: the payout held by the invoice match (a three-way-match failure).
 * - `claimed`: delivered, a damage claim open. `returning`: delivered, a return asked for.
 * - `released`: delivered, received in full, the supplier paid out.
 */
export const SCENARIOS = [
  'released',
  'invoice_hold',
  'short_receipt',
  'part_dispatched',
  'dispatched',
  'delivered',
  'confirmed',
  'paid',
  'pending_payment',
  'cancelled',
  'buyer_cancelled',
  'declined',
  'claimed',
  'returning',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

/** How many orders end each way (72 in all), and how old such an order is, in days. */
export const MIX: Record<Scenario, { count: number; age: readonly [number, number] }> = {
  released: { count: 18, age: [12, HISTORY_DAYS] },
  invoice_hold: { count: 5, age: [9, 95] },
  short_receipt: { count: 6, age: [8, 85] },
  part_dispatched: { count: 5, age: [2, 9] },
  dispatched: { count: 5, age: [1, 3] },
  // Paid out a week after delivery: an older one would be released by the sweep.
  delivered: { count: 6, age: [2, 5] },
  confirmed: { count: 6, age: [1, 4] },
  // Not accepted, not paid: placed today, a few hours ago.
  paid: { count: 5, age: [0, 0] },
  pending_payment: { count: 4, age: [0, 0] },
  cancelled: { count: 3, age: [15, 100] },
  buyer_cancelled: { count: 4, age: [10, 110] },
  declined: { count: 2, age: [20, 70] },
  claimed: { count: 2, age: [3, 6] },
  returning: { count: 1, age: [3, 6] },
};

export interface PlannedLine {
  sku: string;
  quantity: number;
}

export interface PlannedOrder {
  /** 1 to 72: its label is `TEST seed 001`. */
  n: number;
  label: string;
  scenario: Scenario;
  buyer: string;
  /** The index of the site in the buyer's sites. */
  site: number;
  supplier: string;
  lines: PlannedLine[];
  /** Placed this many days ago (0: today, `ageHours` ago). */
  ageDays: number;
  ageHours: number;
}

/** The orders to make, the oldest first. The same for the same seed. */
export function planOrders(seed: number = SEED): PlannedOrder[] {
  const next = generator(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const between = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  const planned: Omit<PlannedOrder, 'n' | 'label'>[] = [];
  for (const scenario of SCENARIOS) {
    const { count, age } = MIX[scenario];
    for (let i = 0; i < count; i += 1) {
      const from = pick(SUPPLIERS);
      const range = PRODUCTS.filter((p) => from.categories.includes(p.category));
      const lineCount = Math.min(range.length, between(1, 3));
      const chosen = new Map<string, PlannedLine>();
      while (chosen.size < lineCount) {
        const product = pick(range);
        const [low, high, step] = product.quantity;
        const steps = Math.floor((high - low) / step);
        chosen.set(product.sku, { sku: product.sku, quantity: low + step * between(0, steps) });
      }
      // The businesses take turns: an equal share each, inside the hourly checkout limit.
      const business = BUYERS[planned.length % BUYERS.length]!;
      planned.push({
        scenario,
        buyer: business.key,
        site: between(0, business.sites.length - 1),
        supplier: from.key,
        lines: [...chosen.values()],
        ageDays: between(age[0], age[1]),
        ageHours: between(2, 9),
      });
    }
  }
  return planned
    .sort((a, b) => b.ageDays - a.ageDays || b.ageHours - a.ageHours)
    .map((order, i) => ({ ...order, n: i + 1, label: labelOf(i + 1) }));
}

/** The supplier's price of a product in paise, before GST. */
export const pricePaise = (product: SeedProduct, from: SeedSupplier): string =>
  String(Math.round((product.rupees * 100 * from.priceBps) / 10_000));

export interface SeedRfq {
  buyer: string;
  site: number;
  name: string;
  lines: readonly PlannedLine[];
  /** The suppliers that bid: the first at its price, the second at its own (dearer, slower). */
  bidders: readonly [string, string];
  /** Left taking bids, ordered from the cheaper bid, or waiting for the business's approval. */
  end: 'open' | 'ordered' | 'approval';
}

/** RFQs from a business's BOQ, each with bids from two suppliers. */
export const RFQS: readonly SeedRfq[] = [
  {
    buyer: 'buyer-1',
    site: 0,
    name: `Villa block C structure ${TEST}`,
    lines: [
      { sku: 'TST-TMT-FE500D-12', quantity: 6000 },
      { sku: 'TST-TMT-FE500D-16', quantity: 4000 },
    ],
    bidders: ['supplier-2', 'supplier-6'],
    end: 'open',
  },
  {
    buyer: 'buyer-1',
    site: 1,
    name: `Tower plinth cement ${TEST}`,
    lines: [{ sku: 'TST-CEM-KAVERI-SHAKTI-OPC-53', quantity: 600 }],
    bidders: ['supplier-1', 'supplier-6'],
    end: 'ordered',
  },
  {
    buyer: 'buyer-2',
    site: 0,
    name: `School block masonry ${TEST}`,
    lines: [
      { sku: 'TST-SOLID-BLOCK-6IN', quantity: 6000 },
      { sku: 'TST-RED-BRICK', quantity: 20000 },
    ],
    bidders: ['supplier-4', 'supplier-6'],
    end: 'open',
  },
  {
    buyer: 'buyer-2',
    site: 2,
    name: `Warehouse columns steel ${TEST}`,
    lines: [
      { sku: 'TST-TMT-FE500-20', quantity: 8000 },
      { sku: 'TST-TMT-FE500-25', quantity: 5000 },
    ],
    bidders: ['supplier-2', 'supplier-6'],
    end: 'ordered',
  },
  {
    buyer: 'buyer-3',
    site: 0,
    name: `Duplex slab cement ${TEST}`,
    lines: [{ sku: 'TST-CEM-NANDI-GOLD-OPC-53', quantity: 400 }],
    bidders: ['supplier-1', 'supplier-6'],
    end: 'approval',
  },
  {
    buyer: 'buyer-3',
    site: 1,
    name: `Clinic foundation steel ${TEST}`,
    lines: [
      { sku: 'TST-TMT-FE500D-10', quantity: 3000 },
      { sku: 'TST-TMT-FE500D-12', quantity: 5000 },
    ],
    bidders: ['supplier-2', 'supplier-6'],
    end: 'approval',
  },
];

/** The business whose purchases need approval: its policy is switched on after its orders. */
export const APPROVAL_BUYER = 'buyer-3';

/** Carts that business's purchaser saves and asks approval of; left waiting. */
export const PENDING_APPROVALS = [
  {
    site: 0,
    name: `Duplex blockwork ${TEST}`,
    sku: 'TST-SOLID-BLOCK-6IN',
    quantity: 4000,
    supplier: 'supplier-4',
  },
  {
    site: 1,
    name: `Clinic plaster sand ${TEST}`,
    sku: 'TST-P-SAND-CFT',
    quantity: 900,
    supplier: 'supplier-3',
  },
  {
    site: 0,
    name: `Duplex slab concrete ${TEST}`,
    sku: 'TST-RMC-M25',
    quantity: 36,
    supplier: 'supplier-5',
  },
] as const;
