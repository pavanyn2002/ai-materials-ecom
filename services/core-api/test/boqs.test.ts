// BOQ imports (docs/design/boq.md, R2-16): the plan's verify (a seeded catalogue and a 50-row BOQ
// of mixed phrasing, at least 45 rows matched to the right variant, the rest kept and marked),
// quantities converted (sq ft to boxes, litres to packs), the AI assist on the mock (labelled, a
// candidate only), the buyer's fixes, the cart set and not added to (B5) with skipped rows
// reported, templates and boards as sources, another buyer's BOQ absent, idempotent making.
// TD-02 (B6–B8): each row's sheet, line and cells kept; ambiguous decimals, headings and a second
// sheet reviewed, never guessed; corrections kept append-only; a 250-row BOQ in resumable batches;
// a tile in two rooms kept as distinct rows on one cart line and into the order; a BOQ larger than
// the cart in batches with its remainder; the uploaded file kept for its owner alone.
// TD-02 review: rows carted apart summed on one line, a held-back row and a row matched again
// taking their units, manual edits trimming the newest sources, a drift never frozen, two adds at
// once, a heading matched once filled and kept into the order and hidden from the seller, a file
// with markup or kept twice refused, discard letting the file go, erasure, another buyer kept out.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  catalogueCategories,
  catalogueProducts,
  catalogueVariants,
  commerceBoqCorrections,
  commerceBoqImports,
  commerceCartLines,
  commerceCartSources,
  mediaObjects,
} from './schema';
import { commercePersonalData } from '../src/modules/commerce';
import { mediaPersonalData } from '../src/modules/media';
import { apiOrderOut } from '../src/modules/sellerapi';
import { configValues } from '../src/modules/settings';
import { seedPlatformTemplates } from '../src/modules/templates';
import { CUSTOMER, SELLER, SITE } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const buyer = () => h.client('household-owner');
const path = (id: string) => ({ params: { path: { id } } });

// ── The catalogue: 28 products, 62 variants, across tiles, paint, putty, sanitaryware, faucets ──

const def = (
  key: string,
  type: 'text' | 'number',
  level: 'product' | 'variant',
  unit?: string,
) => ({
  key,
  label: key,
  type,
  level,
  required: false,
  facet: false,
  ...(unit ? { unit } : {}),
});

type Seeded = [
  title: string,
  brand: string,
  attributes: Record<string, unknown>,
  variants: [sku: string, attributes: Record<string, unknown>][],
];

const tile = (size: string, coverage?: number) => ({
  size,
  ...(coverage ? { coverage_per_box: coverage } : {}),
});

const CATALOGUE: Record<string, Seeded[]> = {
  floor: [
    [
      'Glossy vitrified floor tile',
      'Kajaria',
      { colour: 'Beige', finish: 'Glossy' },
      [
        ['GVT-600', tile('600x600 mm', 15.5)],
        ['GVT-800', tile('800x800 mm', 20.67)],
        ['GVT-1200', tile('600x1200 mm', 23.25)],
      ],
    ],
    [
      'Matt vitrified floor tile',
      'Somany',
      { colour: 'Ivory', finish: 'Matt' },
      [
        ['MVT-600', tile('600x600 mm', 15.5)],
        ['MVT-800', tile('800x800 mm', 20.67)],
      ],
    ],
    [
      'Anti-skid ceramic floor tile',
      'Johnson',
      { colour: 'Grey', finish: 'Matt' },
      [
        ['ASK-300', tile('300x300 mm', 10.76)],
        ['ASK-400', tile('400x400 mm', 12.92)],
      ],
    ],
    [
      'Wooden plank floor tile',
      'Kajaria',
      { colour: 'Teak', finish: 'Matt' },
      [
        ['WPT-200', tile('200x1200 mm', 15.5)],
        ['WPT-150', tile('150x900 mm', 11.62)],
      ],
    ],
    [
      'Double charge vitrified tile',
      'Orient Bell',
      { colour: 'Brown', finish: 'Polished' },
      [
        ['DCV-600', tile('600x600 mm', 15.5)],
        ['DCV-800', tile('800x800 mm', 20.67)],
      ],
    ],
  ],
  wall: [
    [
      'Glossy ceramic wall tile',
      'Kajaria',
      { colour: 'White', finish: 'Glossy' },
      [
        ['GWT-345', tile('300x450 mm', 8.72)],
        ['GWT-360', tile('300x600 mm', 9.69)],
      ],
    ],
    [
      'Kitchen highlighter wall tile',
      'Somany',
      { colour: 'Blue', finish: 'Glossy' },
      [
        ['KHT-345', tile('300x450 mm', 8.72)],
        ['KHT-360', tile('300x600 mm', 9.69)],
      ],
    ],
    [
      'Subway wall tile',
      'Johnson',
      { colour: 'White', finish: 'Glossy' },
      [
        ['SWT-75', tile('75x150 mm')],
        ['SWT-100', tile('100x300 mm')],
      ],
    ],
  ],
  paints: [
    [
      'Royale luxury interior emulsion',
      'Asian Paints',
      { finish: 'Sheen' },
      [
        ['RLE-1', { pack_size: 1 }],
        ['RLE-4', { pack_size: 4 }],
        ['RLE-10', { pack_size: 10 }],
        ['RLE-20', { pack_size: 20 }],
      ],
    ],
    [
      'Tractor interior emulsion',
      'Asian Paints',
      { finish: 'Matt' },
      [
        ['TIE-4', { pack_size: 4 }],
        ['TIE-10', { pack_size: 10 }],
        ['TIE-20', { pack_size: 20 }],
      ],
    ],
    [
      'Apex weatherproof exterior emulsion',
      'Asian Paints',
      {},
      [
        ['AWE-4', { pack_size: 4 }],
        ['AWE-10', { pack_size: 10 }],
        ['AWE-20', { pack_size: 20 }],
      ],
    ],
    [
      'WeatherCoat long life exterior paint',
      'Berger',
      {},
      [
        ['WLL-4', { pack_size: 4 }],
        ['WLL-10', { pack_size: 10 }],
        ['WLL-20', { pack_size: 20 }],
      ],
    ],
    [
      'Synthetic enamel paint',
      'Nerolac',
      { finish: 'Glossy' },
      [
        ['SEP-1', { pack_size: 1 }],
        ['SEP-4', { pack_size: 4 }],
      ],
    ],
    [
      'Acrylic wall primer',
      'Asian Paints',
      {},
      [
        ['AWP-4', { pack_size: 4 }],
        ['AWP-10', { pack_size: 10 }],
        ['AWP-20', { pack_size: 20 }],
      ],
    ],
  ],
  putty: [
    [
      'White cement wall putty',
      'Birla White',
      {},
      [
        ['WCP-20', { pack_weight: 20 }],
        ['WCP-40', { pack_weight: 40 }],
      ],
    ],
  ],
  adhesives: [
    ['Standard tile adhesive', 'Roff', { colour: 'Grey' }, [['STA-20', { pack_weight: 20 }]]],
    [
      'Stone and large tile adhesive',
      'Roff',
      { colour: 'White' },
      [['LTA-20', { pack_weight: 20 }]],
    ],
    [
      'Epoxy tile grout',
      'Laticrete',
      {},
      [
        ['ETG-1', { pack_weight: 1 }],
        ['ETG-5', { pack_weight: 5 }],
      ],
    ],
  ],
  sanitaryware: [
    [
      'Wall-hung EWC with soft-close seat',
      'Hindware',
      {},
      [
        ['WHE-WHT', { colour: 'White' }],
        ['WHE-IVR', { colour: 'Ivory' }],
      ],
    ],
    ['Floor-mounted EWC with S-trap', 'Parryware', {}, [['FME-WHT', { colour: 'White' }]]],
    [
      'Wash basin with full pedestal',
      'Cera',
      {},
      [
        ['WBP-WHT', { colour: 'White' }],
        ['WBP-IVR', { colour: 'Ivory' }],
      ],
    ],
    [
      'Counter-top wash basin',
      'Jaquar',
      { colour: 'White' },
      [
        ['CTB-450', { size: '450 mm' }],
        ['CTB-600', { size: '600 mm' }],
      ],
    ],
    [
      'Stainless steel kitchen sink',
      'Nirali',
      {},
      [
        ['KSS-1B', { bowls: 'Single bowl', size: '24x18 inch' }],
        ['KSS-2B', { bowls: 'Double bowl', size: '45x20 inch' }],
      ],
    ],
  ],
  faucets: [
    [
      'Single lever basin mixer',
      'Jaquar',
      {},
      [
        ['SBM-CHR', { finish: 'Chrome' }],
        ['SBM-BLK', { finish: 'Matt black' }],
      ],
    ],
    [
      'Overhead rain shower',
      'Grohe',
      { finish: 'Chrome' },
      [
        ['ORS-200', { size: '200 mm' }],
        ['ORS-250', { size: '250 mm' }],
      ],
    ],
    ['Health faucet with hose', 'Jaquar', {}, [['HFH-CHR', { finish: 'Chrome' }]]],
    ['Sink mixer with swivel spout', 'Hindware', {}, [['SMS-CHR', { finish: 'Chrome' }]]],
    ['Angle valve', 'Jaquar', {}, [['AGV-CHR', { finish: 'Chrome' }]]],
  ],
};

const TILE_DEFS = [
  def('size', 'text', 'variant'),
  def('colour', 'text', 'product'),
  def('finish', 'text', 'product'),
  def('coverage_per_box', 'number', 'variant', 'sqft'),
];
const PACK_DEFS = [def('pack_weight', 'number', 'variant', 'kg'), def('colour', 'text', 'product')];

/** An active product and its variants, as Ops would have published it; the variants' ids. */
async function insertProduct(categoryId: string, [title, brand, attributes, variants]: Seeded) {
  const db = h.service.db;
  const now = h.clock.now();
  const productId = newId('prd');
  await db.insert(catalogueProducts).values({
    id: productId,
    categoryId,
    slug: `${title.toLowerCase().replace(/[^a-z]+/g, '-')}-${productId.slice(-6).toLowerCase()}`,
    title,
    brand,
    description: title,
    hsn: '6907',
    attributes: attributes as never,
    imageIds: [],
    status: 'active',
    version: 1,
    createdBy: 'usr_ops',
    createdAt: now,
    updatedAt: now,
  });
  const ids: [sku: string, id: string][] = [];
  for (const [position, [sku, values]] of variants.entries()) {
    const id = newId('var');
    await db.insert(catalogueVariants).values({
      id,
      productId,
      sku,
      attributes: values as never,
      status: 'active',
      position,
      createdAt: now,
      updatedAt: now,
    });
    ids.push([sku, id]);
  }
  return ids;
}

/** The categories, as Ops would have made them, and the products above, active. */
async function seedCatalogue(): Promise<Map<string, string>> {
  const db = h.service.db;
  const now = h.clock.now();
  const category = async (name: string, parentId: string | null, attributes: unknown[] = []) => {
    const id = newId('cat');
    await db.insert(catalogueCategories).values({
      id,
      parentId,
      slug: `${name.toLowerCase().replace(/[^a-z]+/g, '-')}-${id.slice(-6).toLowerCase()}`,
      name,
      position: 0,
      status: 'active',
      attributes: attributes as never,
      legalMetrology: false,
      createdBy: 'usr_ops',
      createdAt: now,
      updatedAt: now,
    });
    return id;
  };
  const root = await category('Building materials', null);
  const tiles = await category('Tiles', root, TILE_DEFS);
  const ids: Record<string, string> = {
    floor: await category('Floor tiles', tiles),
    wall: await category('Wall tiles', tiles),
    paints: await category('Paints', root, [
      def('pack_size', 'number', 'variant', 'l'),
      def('finish', 'text', 'product'),
    ]),
    putty: await category('Wall putty', root, PACK_DEFS),
    adhesives: await category('Tile adhesives and grouts', root, PACK_DEFS),
    sanitaryware: await category('Sanitaryware', root, [
      def('colour', 'text', 'variant'),
      def('size', 'text', 'variant'),
    ]),
    faucets: await category('Faucets and showers', root, [def('finish', 'text', 'variant')]),
  };
  const bySku = new Map<string, string>();
  for (const [key, products] of Object.entries(CATALOGUE)) {
    for (const product of products) {
      for (const [sku, id] of await insertProduct(ids[key]!, product)) bySku.set(sku, id);
    }
  }
  return bySku;
}

/** A contractor's 50 rows, phrased their own way, and the SKU each is meant to be (null: none). */
const BOQ: [
  item: string,
  size: string,
  quantity: string,
  unit: string,
  room: string,
  sku: string | null,
][] = [
  ['Anti skid ceramic floor tile', '300 x 300 mm', '45', 'sqft', 'Bathroom', 'ASK-300'],
  ['Glossy ceramic wall tile', '300x450', '180', 'sq ft', 'Bathroom', 'GWT-345'],
  ['Roff tile adhesive (grey)', '', '6', 'bags', 'Bathroom', 'STA-20'],
  ['Wall hung EWC, white', '', '1', 'nos', 'Bathroom', 'WHE-WHT'],
  ['Wash basin with pedestal - ivory', '', '1', 'nos', 'Bathroom', 'WBP-IVR'],
  ['Jaquar single lever basin mixer chrome', '', '1', 'nos', 'Bathroom', 'SBM-CHR'],
  ['Overhead rain shower', '250 mm', '1', 'nos', 'Bathroom', 'ORS-250'],
  ['Health faucet', '', '1', 'nos', 'Bathroom', 'HFH-CHR'],
  ['Angle valve', '', '4', 'nos', 'Bathroom', 'AGV-CHR'],
  ['Epoxy grout', '1 kg', '2', 'nos', 'Bathroom', 'ETG-1'],
  ['Vitrified floor tile 600x600mm, matt ivory', '', '85', 'sqft', 'Kitchen', 'MVT-600'],
  ['Kitchen dado highlighter tile', '300 x 600 mm', '60', 'sqft', 'Kitchen', 'KHT-360'],
  ['Stainless steel sink single bowl', '', '1', 'nos', 'Kitchen', 'KSS-1B'],
  ['Hindware sink mixer with swivel spout', '', '1', 'nos', 'Kitchen', 'SMS-CHR'],
  ['Tractor emulsion', '10 L', '30', 'litres', 'Kitchen', 'TIE-10'],
  ['Acrylic primer for walls', '20 ltr', '40', 'ltr', 'Kitchen', 'AWP-20'],
  ['White cement putty', '40 kg', '3', 'bags', 'Kitchen', 'WCP-40'],
  ['Subway tile white', '75x150 mm', '40', 'sqft', 'Kitchen', 'SWT-75'],
  ['Kajaria glossy vitrified tile', '800x800 mm', '220', 'sqft', 'Living room', 'GVT-800'],
  ['Wooden finish plank tile', '200x1200mm', '150', 'sq.ft', 'Living room', 'WPT-200'],
  ['Double charge vitrified tiles', '600 X 600 MM', '300', 'sqft', 'Living room', 'DCV-600'],
  ['Royale interior emulsion', '4 litre', '8', 'litres', 'Living room', 'RLE-4'],
  ['Apex exterior emulsion', '20 L', '60', 'L', 'Exterior', 'AWE-20'],
  ['Berger weathercoat exterior', '10 L', '20', 'ltrs', 'Exterior', 'WLL-10'],
  ['Synthetic enamel paint for doors', '1 L', '4', 'nos', 'Living room', 'SEP-1'],
  ['Wall putty', '20 kg', '5', 'bags', 'Living room', 'WCP-20'],
  ['Large format tile adhesive', '', '10', 'bags', 'Living room', 'LTA-20'],
  ['Matt vitrified floor tile', '800 x 800', '200', 'sqft', 'Bedroom', 'MVT-800'],
  ['Glossy vitrified tile 600 x 1200 mm', '', '120', 'sqft', 'Bedroom', 'GVT-1200'],
  ['Anti skid tiles for balcony', '400x400 mm', '60', 'sqft', 'Balcony', 'ASK-400'],
  ['Floor mounted EWC', '', '1', 'nos', 'Guest bath', 'FME-WHT'],
  ['Counter top basin', '600 mm', '1', 'nos', 'Guest bath', 'CTB-600'],
  ['Rain shower 200mm', '', '2', 'nos', 'Guest bath', 'ORS-200'],
  ['Basin mixer, matt black', '', '1', 'nos', 'Guest bath', 'SBM-BLK'],
  ['Health faucet with hose, Jaquar', '', '2', 'nos', 'Guest bath', 'HFH-CHR'],
  ['Glossy white wall tiles', '300x600 mm', '150', 'sqft', 'Guest bath', 'GWT-360'],
  ['Epoxy grout 5kg', '', '1', 'nos', 'Guest bath', 'ETG-5'],
  ['Wall hung EWC ivory', '', '1', 'nos', 'Master bath', 'WHE-IVR'],
  ['Wash basin pedestal white', '', '1', 'nos', 'Master bath', 'WBP-WHT'],
  ['Kitchen sink double bowl SS', '', '1', 'nos', 'Utility', 'KSS-2B'],
  ['Tractor emulsion 20 L', '', '100', 'L', 'Bedroom', 'TIE-20'],
  ['Royale luxury emulsion', '20 L', '40', 'L', 'Bedroom', 'RLE-20'],
  ['Primer', '10 L', '10', 'L', 'Bedroom', 'AWP-10'],
  ['White cement wall putty 20kg', '', '4', 'bags', 'Bedroom', 'WCP-20'],
  ['Stone tile adhesive', '', '4', 'bags', 'Balcony', 'LTA-20'],
  ['Angle valve AGV-CHR', '', '2', 'nos', 'Utility', 'AGV-CHR'],
  // Not in the catalogue, or not settled by the rules: kept, and marked.
  ['Kitchen chimney 90 cm', '', '1', 'nos', 'Kitchen', null],
  ['Labour for tiling', '', '1', 'lot', 'All', null],
  ['PVC conduit pipe 25 mm', '', '30', 'm', 'All', null],
  ['Vitrified floor tile', '600x600 mm', '100', 'sqft', 'Bedroom', null],
];

const rowsOf = (rows: typeof BOQ) =>
  rows.map(([item, size, quantity, unit, room]) => ({
    item,
    ...(size ? { size } : {}),
    quantity,
    unit,
    room,
  }));

const make = (body: Record<string, unknown>, key = randomUUID(), who = buyer()) =>
  who.POST('/v1/boqs', {
    params: { header: { 'idempotency-key': key } },
    body: { name: 'Our flat', ...body } as never,
  });

async function made(body: Record<string, unknown>) {
  const res = await make(body);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

describe('the plan’s verify', () => {
  it('matches at least 45 of a 50-row BOQ to the right variant and keeps the rest, marked', async () => {
    const bySku = await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ) });
    expect(boq).toMatchObject({ status: 'review', source: 'upload', sourceRef: null });
    // B1: every row, in order.
    expect(boq.rows.map((r) => [r.rowNo, r.item])).toEqual(BOQ.map(([item], i) => [i + 1, item]));
    const right = boq.rows.filter((r, i) => {
      const sku = BOQ[i]![5];
      return sku !== null && r.match.status === 'matched' && r.match.variantId === bySku.get(sku);
    });
    expect(right.length).toBeGreaterThanOrEqual(45);
    expect(right).toHaveLength(46);
    // Nothing is matched to the wrong variant; the rest are unmatched or ambiguous.
    for (const [i, row] of boq.rows.entries()) {
      if (right.includes(row)) continue;
      expect(['unmatched', 'ambiguous'], `row ${i + 1}: ${row.item}`).toContain(row.match.status);
      expect(row.cartQuantity).toBeNull();
    }
    const at = (rowNo: number) => boq.rows[rowNo - 1]!;
    expect(at(47).match.status).toBe('unmatched');
    expect(at(50)).toMatchObject({ match: { status: 'ambiguous' } });
    expect(
      at(50)
        .candidates.slice(0, 3)
        .map((c) => c.sku)
        .sort(),
    ).toEqual(['DCV-600', 'GVT-600', 'MVT-600']);
    // A SKU in the item wins (§5.1); the card names the variant.
    expect(at(46)).toMatchObject({
      match: { source: 'sku', confirmed: true },
      variant: { sku: 'AGV-CHR', title: 'Angle valve', productSlug: expect.any(String) },
    });
    expect(at(1).match).toMatchObject({ source: 'rules', confirmed: false, ai: null });

    // B4: 220 sq ft of 20.67 sq ft boxes with 10% wastage is 12 boxes; 30 L of 10 L packs is 3.
    expect(at(19)).toMatchObject({ cartQuantity: 12, conversion: 'converted' });
    expect(at(15)).toMatchObject({ cartQuantity: 3, conversion: 'converted' });
    expect(at(9)).toMatchObject({ cartQuantity: 4, conversion: 'as_given' });
    // Subway tiles have no coverage: the row's number stands, and it says so.
    expect(at(18)).toMatchObject({ cartQuantity: 40, conversion: 'unit_unclear' });

    const list = await buyer().GET('/v1/boqs');
    expect(list.data?.boqs).toEqual([
      expect.objectContaining({ id: boq.id, counts: expect.objectContaining({ rows: 50 }) }),
    ]);
  });
});

describe('the AI assist (§5.5, B2, B3)', () => {
  it('matches open rows to an offered candidate, labelled until the buyer confirms', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(46)) });
    const res = await buyer().POST('/v1/boqs/{id}/assist', path(boq.id));
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    const draft = (res.data as { draft: typeof boq; meta: { callId: string } }).draft;
    // The mock picks each row's first candidate: the ambiguous tile row's best.
    const tileRow = draft.rows[3]!;
    expect(tileRow.match).toMatchObject({
      status: 'matched',
      source: 'ai',
      confirmed: false,
      ai: { model: 'mock-claude', promptVersion: expect.any(String), callId: expect.any(String) },
    });
    expect(boq.rows[3]!.candidates.map((c) => c.variantId)).toContain(tileRow.match.variantId);
    expect(tileRow.cartQuantity).toBe(8);
    // B3: no ids, names or contact details reach the provider.
    const sent = h.ai.requests
      .at(-1)!
      .parts.map((p) => (p.kind === 'text' ? p.text : ''))
      .join('\n');
    expect(sent).toContain('c1:');
    expect(sent).not.toMatch(/var_|\[ref\]/);

    // A quantity alone leaves the match the AI's, unconfirmed, and the cart holds it back (B2).
    const fix = (body: Record<string, unknown>) =>
      buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
        params: { path: { id: boq.id, rowNo: 4 } },
        body: body as never,
      });
    const quantity = await fix({ quantity: 9 });
    expect(quantity.data?.rows[3]).toMatchObject({
      match: { source: 'ai', confirmed: false },
      cartQuantity: 9,
    });
    const held = await buyer().POST('/v1/boqs/{id}/cart', {
      ...path(boq.id),
      body: { city: 'Bengaluru' },
    });
    // The mock chose for every row it was asked about, so each is held back.
    expect(held.data?.added).toEqual([]);
    expect(held.data?.skipped).toContainEqual({ rowNo: 4, code: 'unconfirmed' });
    expect(held.data?.skipped.every((s) => s.code === 'unconfirmed')).toBe(true);
    // The same variant again confirms it; the AI's call stays on the row for the audit.
    const confirmed = await fix({ variantId: tileRow.match.variantId });
    expect(confirmed.data?.rows[3]).toMatchObject({
      match: { source: 'ai', confirmed: true, ai: tileRow.match.ai },
      cartQuantity: 9,
    });

    // The buyer confirms another candidate: the row is theirs.
    const other = boq.rows[3]!.candidates.find((c) => c.variantId !== tileRow.match.variantId)!;
    const fixed = await buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 4 } },
      body: { variantId: other.variantId },
    });
    expect(fixed.data?.rows[3]!.match).toMatchObject({
      variantId: other.variantId,
      source: 'buyer',
      confirmed: true,
      ai: null,
    });
  });

  it('changes nothing when the answer cannot be used', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(49)) });
    h.ai.inject('invalid');
    const res = await buyer().POST('/v1/boqs/{id}/assist', path(boq.id));
    expect(res.data).toEqual({ draft: null, reason: 'invalid_output' });
    const after = await buyer().GET('/v1/boqs/{id}', path(boq.id));
    expect(after.data?.rows[0]!.match.status).toBe('ambiguous');
  });
});

describe("the buyer's fixes", () => {
  it('leaves a row out, changes a quantity, and refuses what is not on sale', async () => {
    const bySku = await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 2)) });
    const put = (rowNo: number, body: Record<string, unknown>) =>
      buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
        params: { path: { id: boq.id, rowNo } },
        body: body as never,
      });
    const out = await put(1, { leftOut: true });
    expect(out.data?.rows[0]).toMatchObject({
      match: { status: 'left_out', variantId: null, source: 'buyer' },
      cartQuantity: null,
    });
    // A quantity alone changes the quantity, not whose match it is.
    const quantity = await put(2, { quantity: 25 });
    expect(quantity.data?.rows[1]).toMatchObject({
      match: { status: 'matched', source: 'rules', confirmed: false },
      cartQuantity: 25,
      conversion: 'as_given',
    });
    // The same variant again confirms the match and keeps the buyer's quantity (B2).
    const same = await put(2, { variantId: quantity.data!.rows[1]!.match.variantId });
    expect(same.data?.rows[1]).toMatchObject({
      match: { status: 'matched', source: 'rules', confirmed: true },
      cartQuantity: 25,
    });
    const chosen = await put(1, { variantId: bySku.get('ASK-400') });
    expect(chosen.data?.rows[0]).toMatchObject({ match: { status: 'matched' }, cartQuantity: 4 });
    await h.service.db
      .update(catalogueVariants)
      .set({ status: 'discontinued' })
      .where(eq(catalogueVariants.id, bySku.get('ASK-300')!));
    expect((await put(1, { variantId: bySku.get('ASK-300') })).response.status).toBe(422);
    expect((await put(3, { leftOut: true })).response.status).toBe(404);
  });
});

describe('into the cart (B5)', () => {
  it('sets each line to the BOQ’s quantity, never adding, and reports rows it skipped', async () => {
    const set = await m.market();
    const [[, putty]] = (await insertProduct(set.adhesivesId, [
      'White putty',
      'Birla White',
      {},
      [['PUTTY-40', {}]],
    ])) as [[string, string]];
    const [[, primer]] = (await insertProduct(set.adhesivesId, [
      'Wall primer',
      'Asian Paints',
      {},
      [['PRIM-10', {}]],
    ])) as [[string, string]];
    // Already in the cart: three boxes of the tiles.
    await m.addToCart(set.tiles, 3, set.tileOffer);
    const boq = await made({
      rows: [
        { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes' },
        { item: 'Tile adhesive', quantity: '5', unit: 'bags' },
        { item: 'White putty PUTTY-40', quantity: '2', unit: 'bags' },
        { item: 'Primer PRIM-10', quantity: '1', unit: 'nos' },
        { item: 'Kitchen chimney', quantity: '1', unit: 'nos' },
        // A unit nothing converts: matched, its number kept, but not carted as it stands (B4).
        { item: 'Tile adhesive', quantity: '50', unit: 'kg' },
      ],
    });
    expect(boq.rows.map((r) => r.match.status)).toEqual([
      'matched',
      'matched',
      'matched',
      'matched',
      'unmatched',
      'matched',
    ]);
    expect(boq.rows[5]).toMatchObject({ cartQuantity: 50, conversion: 'unit_unclear' });
    // The primer goes off sale before the cart.
    await h.service.db
      .update(catalogueVariants)
      .set({ status: 'discontinued' })
      .where(eq(catalogueVariants.id, primer));
    const toCart = () =>
      buyer().POST('/v1/boqs/{id}/cart', { ...path(boq.id), body: { city: 'Bengaluru' } });
    const first = await toCart();
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data).toMatchObject({
      boq: { status: 'carted', cartedAt: expect.any(String) },
      added: [
        { rowNo: 1, variantId: set.tiles, quantity: 12 },
        { rowNo: 2, variantId: set.adhesive, quantity: 5 },
      ],
      skipped: [
        { rowNo: 3, code: 'NOT_OFFERED' },
        { rowNo: 4, code: 'variant_unavailable' },
        { rowNo: 6, code: 'unit_unclear' },
      ],
    });
    await toCart();
    const lines = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.customerId, CUSTOMER));
    expect(Object.fromEntries(lines.map((l) => [l.variantId, l.quantity]))).toEqual({
      [set.tiles]: 12,
      [set.adhesive]: 5,
    });
    expect(lines.some((l) => l.variantId === putty)).toBe(false);
    // Changed again, it is back in review.
    const fixed = await buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 2 } },
      body: { quantity: 6 },
    });
    expect(fixed.data?.status).toBe('review');
    // Given a quantity by the buyer, the unclear row goes in with the other adhesive row.
    await buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 6 } },
      body: { quantity: 2 },
    });
    const third = await toCart();
    expect(third.data?.added).toContainEqual({ rowNo: 6, variantId: set.adhesive, quantity: 2 });
    const [adhesiveLine] = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.variantId, set.adhesive));
    expect(adhesiveLine?.quantity).toBe(8);
  });
});

describe('candidates in a large catalogue (§5.2)', () => {
  it('finds the variant meant though its category has hundreds sorting before it', async () => {
    const db = h.service.db;
    const now = h.clock.now();
    const category = async (name: string, status: 'active' | 'archived') => {
      const id = newId('cat');
      await db.insert(catalogueCategories).values({
        id,
        parentId: null,
        slug: `${name.toLowerCase().replace(/[^a-z]+/g, '-')}-${id.slice(-6).toLowerCase()}`,
        name,
        position: 0,
        status,
        attributes: [] as never,
        legalMetrology: false,
        createdBy: 'usr_ops',
        createdAt: now,
        updatedAt: now,
      });
      return id;
    };
    const floor = await category('Floor tiles', 'active');
    const archived = await category('Old stock', 'archived');
    /** Products of one variant each, inserted at once. */
    const many = async (categoryId: string, titles: string[]) => {
      const ids = titles.map(() => newId('prd'));
      await db.insert(catalogueProducts).values(
        titles.map((title, i) => ({
          id: ids[i]!,
          categoryId,
          slug: `p-${randomUUID()}`,
          title,
          brand: 'Generic',
          description: title,
          hsn: '6907',
          attributes: {} as never,
          imageIds: [],
          status: 'active' as const,
          version: 1,
          createdBy: 'usr_ops',
          createdAt: now,
          updatedAt: now,
        })),
      );
      await db.insert(catalogueVariants).values(
        ids.map((productId) => ({
          id: newId('var'),
          productId,
          sku: `BULK-${randomUUID().slice(0, 8)}`,
          attributes: {} as never,
          status: 'active' as const,
          position: 0,
          createdAt: now,
          updatedAt: now,
        })),
      );
    };
    // 250 floor tiles that sort first, and the title meant again in a category that is gone.
    await many(
      floor,
      Array.from({ length: 250 }, (_, i) => `Aaa glazed floor tile ${i}`),
    );
    await many(archived, ['Zebra marble floor tile', 'Zebra marble floor tile']);
    const [[, zebra]] = (await insertProduct(floor, [
      'Zebra marble floor tile',
      'Generic',
      {},
      [['ZMT-1', {}]],
    ])) as [[string, string]];
    const boq = await made({
      rows: [{ item: 'Zebra marble floor tile', quantity: '4', unit: 'nos' }],
    });
    expect(boq.rows[0]!.match).toMatchObject({ status: 'matched', variantId: zebra });
  });
});

describe('templates and boards as sources', () => {
  it('starts from a published room-wise template', async () => {
    await seedCatalogue();
    await seedPlatformTemplates(h.service.db, h.clock, { userId: 'system' });
    const templates = await buyer().GET('/v1/boq-templates');
    expect(templates.data?.boqTemplates.map((t) => t.key)).toEqual([
      'boq.bathroom',
      'boq.kitchen',
      'boq.living-room',
    ]);
    const boq = await made({ templateKey: 'boq.bathroom' });
    expect(boq).toMatchObject({ source: 'template', sourceRef: 'boq.bathroom' });
    expect(boq.rows).toHaveLength(8);
    expect(boq.rows.every((r) => r.room === 'Bathroom')).toBe(true);
    expect(boq.rows[0]).toMatchObject({
      item: 'Anti-skid floor tile',
      variant: { sku: 'ASK-300' },
      cartQuantity: 5,
    });
    expect((await make({ templateKey: 'boq.garage' })).response.status).toBe(422);
  });

  it('makes a row of each board item, a saved variant matched by its SKU', async () => {
    await seedCatalogue();
    const slugOf = async (sku: string) =>
      (
        await h.service.db
          .select({ slug: catalogueProducts.slug })
          .from(catalogueProducts)
          .innerJoin(catalogueVariants, eq(catalogueVariants.productId, catalogueProducts.id))
          .where(eq(catalogueVariants.sku, sku))
      )[0]!.slug;
    const board = await buyer().POST('/v1/me/boards', {
      body: {
        name: 'Bathroom ideas',
        items: [
          { productSlug: await slugOf('GVT-800'), sku: 'GVT-800' },
          { productSlug: await slugOf('HFH-CHR') },
        ],
      },
    });
    expect(board.response.status, JSON.stringify(board.error)).toBe(201);
    const boardId = board.data!.board.id;
    const boq = await made({ boardId });
    expect(boq).toMatchObject({ source: 'board', sourceRef: boardId });
    expect(
      boq.rows.map((r) => [r.variant?.sku, r.match.source, r.cartQuantity, r.unit]).sort(),
    ).toEqual([
      ['GVT-800', 'sku', 1, 'nos'],
      ['HFH-CHR', 'rules', 1, 'nos'],
    ]);
    // Another buyer's board is not theirs to use.
    const theirs = await make({ boardId }, randomUUID(), h.client('org-owner'));
    expect(theirs.response.status).toBe(404);
  });
});

describe('ownership, limits and replays', () => {
  it('hides a BOQ from everyone but its buyer, and discards it', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 1)) });
    const other = h.client('org-owner');
    expect((await other.GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
    expect(
      (await other.POST('/v1/boqs/{id}/cart', { ...path(boq.id), body: { city: 'Bengaluru' } }))
        .response.status,
    ).toBe(404);
    expect((await other.DELETE('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
    expect((await buyer().DELETE('/v1/boqs/{id}', path(boq.id))).response.status).toBe(204);
    expect((await buyer().GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
    expect((await buyer().GET('/v1/boqs')).data?.boqs).toEqual([]);
  });

  it('refuses what is not one source with 1 to 200 rows', async () => {
    const status = async (body: Record<string, unknown>) => (await make(body)).response.status;
    expect(await status({})).toBe(422);
    expect(await status({ rows: [{ item: 'Tile', quantity: 'ten', unit: 'nos' }] })).toBe(422);
    expect(await status({ rows: [], templateKey: 'boq.bathroom' })).toBe(422);
  });

  it('keeps a buyer to 50 BOQs (409 BOQ_LIMIT) until they delete one', async () => {
    await seedCatalogue();
    const first = await made({ rows: rowsOf(BOQ.slice(0, 1)) });
    const [stored] = await h.service.db
      .select()
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.id, first.id));
    await h.service.db
      .insert(commerceBoqImports)
      .values(Array.from({ length: 49 }, () => ({ ...stored!, id: newId('boq') })));
    const full = await make({ rows: rowsOf(BOQ.slice(0, 1)) });
    expect(full.response.status).toBe(409);
    expect(full.error).toMatchObject({ error: { code: 'BOQ_LIMIT' } });
    const list = await buyer().GET('/v1/boqs');
    expect(list.data?.boqs).toHaveLength(50);
    expect(list.data?.boqs[0]?.counts).toEqual({
      rows: 1,
      matched: 1,
      ambiguous: 0,
      unmatched: 0,
      leftOut: 0,
      toReview: 0,
    });
    await buyer().DELETE('/v1/boqs/{id}', path(first.id));
    expect((await make({ rows: rowsOf(BOQ.slice(0, 1)) })).response.status).toBe(201);
  });

  it('makes one BOQ for one Idempotency-Key', async () => {
    await seedCatalogue();
    const key = randomUUID();
    const body = { rows: rowsOf(BOQ.slice(0, 3)) };
    const first = await make(body, key);
    const again = await make(body, key);
    expect(again.response.status).toBe(201);
    expect(again.data?.id).toBe(first.data?.id);
    const rows = await h.service.db
      .select()
      .from(commerceBoqImports)
      .where(eq(commerceBoqImports.customerId, CUSTOMER));
    expect(rows).toHaveLength(1);
  });
});

// ── TD-02 (boq.md B6–B9; the TD-01 audit §7.2 items 2–8) ────────────────────────────────────────

/** A value of the register in force at once, as Ops' edit leaves it (configuration.md S3). */
async function setLimit(key: string, value: unknown) {
  h.clock.advance(1_000);
  const now = h.clock.now();
  await h.service.db.insert(configValues).values({
    id: newId('cfv'),
    key,
    scope: 'default',
    value,
    validFrom: now,
    status: 'active',
    approval: 'one',
    createdBy: 'system',
    createdAt: now,
    activatedBy: 'system',
    activatedAt: now,
  });
  await h.deps.settings.reload();
}

/** A row as web's reader sends it: its values, and where it was read (B6). */
const sourced = (
  row: Record<string, string>,
  at: { sheet?: string | null; line: number; cells?: Record<string, string> },
  extra: Record<string, unknown> = {},
) => ({
  ...row,
  source: { sheet: at.sheet ?? null, line: at.line, page: null, cells: at.cells ?? row, ...extra },
});

const correct = (id: string, rowNo: number, body: Record<string, unknown>) =>
  buyer().POST('/v1/boqs/{id}/rows/{rowNo}/corrections', {
    params: { path: { id, rowNo } },
    body: body as never,
  });

describe('provenance, review and corrections (B6, B7)', () => {
  it('keeps each row’s sheet, line and cells; reviews ambiguous decimals and headings, never guessing', async () => {
    await seedCatalogue();
    const boq = await made({
      rows: [
        // A heading merged across the sheet's columns: kept, never matched, never carted.
        sourced({ item: 'GROUND FLOOR: FLOORING' }, { sheet: 'Ground floor', line: 3 }),
        // A reader that guessed "1,200" as twelve hundred: the server does not trust the guess.
        sourced(
          { item: 'Glossy ceramic wall tile', size: '300x450', quantity: '1200', unit: 'sqft' },
          {
            sheet: 'Ground floor',
            line: 4,
            cells: { item: 'Glossy ceramic wall tile', quantity: '1,200', unit: 'sqft' },
          },
        ),
        // "1.200" with no quantity sent: ambiguous too.
        sourced(
          { item: 'Anti skid ceramic floor tile', size: '300 x 300 mm', unit: 'sqft' },
          { sheet: 'Ground floor', line: 5, cells: { quantity: '1.200' } },
        ),
        // A workbook's number cell: a number has no separator to misread.
        sourced(
          { item: 'Angle valve AGV-CHR', quantity: '1.25', unit: 'nos' },
          { sheet: 'Ground floor', line: 6, cells: { quantity: '1.25' } },
          { quantityIsNumber: true },
        ),
        // The second sheet's rows keep their sheet (B6).
        sourced(
          { item: 'Health faucet', quantity: '2', unit: 'nos', room: 'Bath' },
          { sheet: 'First floor', line: 2 },
        ),
        // A grouping with decimals says which mark is which: read, not flagged.
        sourced(
          { item: 'Wall putty', size: '20 kg', unit: 'bags' },
          { sheet: 'First floor', line: 3, cells: { quantity: '1,200.5' } },
        ),
      ],
    });
    const at = (rowNo: number) => boq.rows[rowNo - 1]!;
    expect(at(1)).toMatchObject({
      quantity: null,
      review: ['heading'],
      match: { status: 'unmatched' },
      candidates: [],
      source: { sheet: 'Ground floor', line: 3, page: null },
    });
    expect(at(2)).toMatchObject({
      quantity: null,
      review: ['ambiguous_decimal'],
      match: { status: 'matched' },
      cartQuantity: null,
      conversion: null,
      source: { cells: { quantity: '1,200' } },
    });
    expect(at(3)).toMatchObject({ quantity: null, review: ['ambiguous_decimal'] });
    expect(at(4)).toMatchObject({ quantity: '1.25', review: [], cartQuantity: 2 });
    expect(at(5)).toMatchObject({ review: [], source: { sheet: 'First floor', line: 2 } });
    expect(at(6)).toMatchObject({ quantity: '1200.5', review: [] });
    const list = await buyer().GET('/v1/boqs');
    expect(list.data?.boqs[0]?.counts).toMatchObject({ rows: 6, toReview: 3 });

    // The buyer says what "1,200" meant: kept as a correction, converted with its working.
    const fixed = await correct(boq.id, 2, { quantity: '1200' });
    expect(fixed.response.status, JSON.stringify(fixed.error)).toBe(200);
    expect(fixed.data?.rows[1]).toMatchObject({
      quantity: '1200',
      review: [],
      // 1,200 sq ft × 1.1 ÷ 8.72 sq ft a box = 151.38 → 152 boxes.
      cartQuantity: 152,
      conversion: 'converted',
      conversionDetail: {
        basis: 'area',
        wastageBps: 1000,
        per: '8.72',
        perUnit: 'sqft',
        container: 'box',
        exact: '151.38',
      },
      source: { cells: { quantity: '1,200' } },
      corrections: [{ before: { quantity: null }, after: { quantity: '1200' }, actorId: CUSTOMER }],
    });
    // The heading corrected into a row: matched again by its new words (its SKU).
    const heading = await correct(boq.id, 1, {
      item: 'Angle valve AGV-CHR',
      quantity: '2',
      unit: 'nos',
    });
    expect(heading.data?.rows[0]).toMatchObject({
      item: 'Angle valve AGV-CHR',
      review: [],
      match: { status: 'matched', source: 'sku' },
      cartQuantity: 2,
      source: { cells: { item: 'GROUND FLOOR: FLOORING' } },
    });
    // Nothing changed, a bad quantity and an empty item are refused; nothing is kept for them.
    expect((await correct(boq.id, 2, { quantity: '1200' })).error?.error.code).toBe(
      'NOTHING_TO_CORRECT',
    );
    expect((await correct(boq.id, 3, { quantity: '1,200' })).response.status).toBe(422);
    expect((await correct(boq.id, 3, { item: '' })).response.status).toBe(422);
    expect((await correct(boq.id, 9, { quantity: '1' })).response.status).toBe(404);

    // Into the cart: the row still to review is held back, never guessed (B7).
    const carted = await buyer().POST('/v1/boqs/{id}/cart', {
      ...path(boq.id),
      body: { city: 'Bengaluru' },
    });
    expect(carted.data?.skipped).toContainEqual({ rowNo: 3, code: 'needs_review' });
  });

  it('keeps corrections as made: no update, and gone only with their BOQ', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 2)) });
    await correct(boq.id, 1, { room: 'Master bath' });
    await correct(boq.id, 1, { room: 'Guest bath' });
    const kept = await h.service.db
      .select()
      .from(commerceBoqCorrections)
      .where(eq(commerceBoqCorrections.boqId, boq.id));
    expect(kept.map((c) => [c.before, c.after])).toEqual([
      [{ room: 'Bathroom' }, { room: 'Master bath' }],
      [{ room: 'Master bath' }, { room: 'Guest bath' }],
    ]);
    // Drizzle wraps the database error; the trigger's message is on its cause.
    const appendOnly = {
      cause: expect.objectContaining({ message: expect.stringMatching(/append-only/) }),
    };
    await expect(
      h.service.db.execute(sql`update commerce_boq_corrections set after = '{}'::jsonb`),
    ).rejects.toMatchObject(appendOnly);
    await expect(
      h.service.db.execute(sql`delete from commerce_boq_corrections`),
    ).rejects.toMatchObject(appendOnly);
    // Erasure deletes the BOQ: its corrections go with it.
    await h.service.db.delete(commerceBoqImports).where(eq(commerceBoqImports.id, boq.id));
    expect(
      await h.service.db
        .select()
        .from(commerceBoqCorrections)
        .where(eq(commerceBoqCorrections.boqId, boq.id)),
    ).toEqual([]);
  });
});

describe('a large BOQ in resumable batches (§4, B6)', () => {
  const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) =>
      sourced(
        { item: `Kitchen chimney model ${from + i}`, quantity: '1', unit: 'nos' },
        { sheet: 'BOQ', line: from + i + 1 },
      ),
    );
  const addRows = (id: string, fromRowNo: number, batch: unknown[]) =>
    buyer().POST('/v1/boqs/{id}/rows', {
      ...path(id),
      body: { fromRowNo, rows: batch } as never,
    });

  it('shows the row limit, then takes 250 rows in batches of 100, a retried batch once', async () => {
    // As shipped, 200 rows: a 250-row file is refused before anything is kept, saying the limit.
    const over = await make({ rows: rows(1, 100), expectedRows: 250 });
    expect(over.response.status).toBe(422);
    expect(over.error?.error.message).toContain('1 to 200 rows');
    await setLimit('commerce.boq.max_rows', 300);
    // A request carries at most a batch.
    expect((await make({ rows: rows(1, 101), expectedRows: 250 })).response.status).toBe(422);

    const first = await made({ rows: rows(1, 100), expectedRows: 250 });
    expect(first).toMatchObject({ expectedRows: 250 });
    expect(first.rows).toHaveLength(100);
    const second = await addRows(first.id, 101, rows(101, 100));
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);
    expect(second.data?.rows.map((r) => r.rowNo).slice(99, 101)).toEqual([100, 101]);
    // The connection dropped and the browser sent the batch again: taken once.
    const replay = await addRows(first.id, 101, rows(101, 100));
    expect(replay.data?.rows).toHaveLength(200);
    // Other rows over the same range are another file's: refused, never taken as the old ones.
    const other = await addRows(first.id, 101, rows(1101, 100));
    expect(other.error?.error.code).toBe('BOQ_BATCH_CONFLICT');
    // A batch that skips rows names the next one.
    const gap = await addRows(first.id, 220, rows(220, 10));
    expect(gap.response.status).toBe(409);
    expect(gap.error?.error).toMatchObject({ code: 'BOQ_BATCH_GAP', details: { nextRowNo: 201 } });
    const last = await addRows(first.id, 201, rows(201, 50));
    expect(last.data?.rows).toHaveLength(250);
    expect(last.data?.rows.at(-1)).toMatchObject({
      rowNo: 250,
      source: { sheet: 'BOQ', line: 251 },
    });
    // Past the declared total, and on a BOQ that came whole, nothing more is taken.
    expect((await addRows(first.id, 251, rows(251, 1))).response.status).toBe(422);
    const whole = await made({ rows: rows(1, 2) });
    expect((await addRows(whole.id, 3, rows(3, 1))).error?.error.code).toBe('BOQ_COMPLETE');
  });
});

describe('lineage through the cart and checkout (B5, B8)', () => {
  /** The tile in two rooms (and once again in the first), and the adhesive. */
  const tileRows = [
    sourced(
      { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes', room: 'Bathroom' },
      { sheet: 'Flat', line: 2 },
    ),
    sourced(
      { item: 'Grey floor tile TILE-600-GRY', quantity: '8', unit: 'boxes', room: 'Kitchen' },
      { sheet: 'Flat', line: 3 },
    ),
    sourced(
      { item: 'Grey floor tile TILE-600-GRY', quantity: '2', unit: 'boxes', room: 'Bathroom' },
      { sheet: 'Flat', line: 4 },
    ),
    sourced(
      { item: 'Tile adhesive ADH-20', quantity: '5', unit: 'bags', room: 'Kitchen' },
      { sheet: 'Flat', line: 5 },
    ),
  ];
  const toCart = (id: string) =>
    buyer().POST('/v1/boqs/{id}/cart', { ...path(id), body: { city: 'Bengaluru' } });

  it('keeps a tile repeated in two rooms as distinct rows on one line, into the order', async () => {
    const set = await m.market();
    const boq = await made({ rows: tileRows });
    // The same line twice in one room asks for a look; another room is another line (B7).
    expect(boq.rows.map((r) => r.review)).toEqual([[], [], ['duplicate'], []]);
    const carted = await toCart(boq.id);
    expect(carted.response.status, JSON.stringify(carted.error)).toBe(200);
    expect(carted.data).toMatchObject({ skipped: [], remaining: [], cartLimit: 50 });
    const [line] = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.variantId, set.tiles));
    expect(line?.quantity).toBe(22);
    const sources = await h.service.db
      .select()
      .from(commerceCartSources)
      .where(eq(commerceCartSources.cartLineId, line!.id));
    expect(sources.map((s) => [s.rowNo, s.quantity]).sort()).toEqual([
      [1, 12],
      [2, 8],
      [3, 2],
    ]);
    // Carted again: set, never added (B5), the rows still on the one line.
    await toCart(boq.id);
    const [again] = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.variantId, set.tiles));
    expect(again?.quantity).toBe(22);
    expect((await buyer().GET('/v1/boqs/{id}', path(boq.id))).data?.rows[0]?.progress).toBe(
      'in_cart',
    );

    // Checkout freezes each line's rows into its order line; paid, the rows are ordered.
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    const lines = (
      await Promise.all(placed.checkout.orders.map(async (o) => (await m.order(o.id)).lines))
    ).flat();
    const tileLine = lines.find((l) => l.variantId === set.tiles)!;
    expect(tileLine.quantity).toBe(22);
    expect(tileLine.sources).toEqual([
      { boqId: boq.id, rowNo: 1, quantity: 12 },
      { boqId: boq.id, rowNo: 2, quantity: 8 },
      { boqId: boq.id, rowNo: 3, quantity: 2 },
    ]);
    expect(lines.find((l) => l.variantId === set.adhesive)?.sources).toEqual([
      { boqId: boq.id, rowNo: 4, quantity: 5 },
    ]);
    const tileOrder = placed.checkout.orders.find((o) =>
      o.lines.some((l) => l.variantId === set.tiles),
    );
    // The tile's seller sells the adhesive too: one order, each line with its own rows.
    expect(tileOrder?.boqSources).toEqual([
      { lineNo: 1, boqId: boq.id, rowNo: 1, quantity: 12 },
      { lineNo: 1, boqId: boq.id, rowNo: 2, quantity: 8 },
      { lineNo: 1, boqId: boq.id, rowNo: 3, quantity: 2 },
      { lineNo: 2, boqId: boq.id, rowNo: 4, quantity: 5 },
    ]);
    const after = await buyer().GET('/v1/boqs/{id}', path(boq.id));
    expect(after.data?.rows.map((r) => r.progress)).toEqual([
      'ordered',
      'ordered',
      'ordered',
      'ordered',
    ]);
    // The next add finds nothing left: every row was bought.
    expect((await toCart(boq.id)).error?.error.code).toBe('NOTHING_TO_CART');
  });

  it('adds a BOQ larger than the cart in batches, the rest shown as the remainder', async () => {
    const set = await m.market();
    await setLimit('commerce.cart.max_lines', 1);
    const boq = await made({ rows: [tileRows[0]!, tileRows[3]!] });
    const first = await toCart(boq.id);
    expect(first.data).toMatchObject({
      added: [{ rowNo: 1, variantId: set.tiles, quantity: 12 }],
      skipped: [],
      remaining: [2],
      cartLimit: 1,
    });
    // After the first batch's checkout, the next add takes the remainder, not the bought rows.
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    const second = await toCart(boq.id);
    expect(second.data).toMatchObject({
      added: [{ rowNo: 2, variantId: set.adhesive, quantity: 5 }],
      remaining: [],
    });
    expect(second.data?.boq.rows.map((r) => r.progress)).toEqual(['ordered', 'in_cart']);
  });
});

describe('the uploaded file kept (B6)', () => {
  async function csvUpload(token: string) {
    const bytes = new TextEncoder().encode('item,quantity\nTile,4\n');
    const signed = await h.client(token).POST('/v1/media/uploads', {
      body: { purpose: 'boq_source', contentType: 'text/csv', sizeBytes: bytes.byteLength },
    });
    expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
    const id = signed.data!.id;
    const [row] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
    h.mediaStore.upload(row!.storageKey, bytes, 'text/csv');
    const done = await h.client(token).POST('/v1/media/{mediaId}/complete', {
      params: { path: { mediaId: id } },
    });
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    return id;
  }

  it('keeps the buyer’s own file for the retention in force, for them alone', async () => {
    await seedCatalogue();
    const mine = await csvUpload('household-owner');
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 1)), sourceMediaId: mine });
    expect(boq.sourceMediaId).toBe(mine);
    const [kept] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, mine));
    // A year from now (commerce.boq.source_retention_days), whatever lookups follow.
    expect(kept?.expiresAt?.getTime()).toBe(h.clock.now().getTime() + 365 * 86_400_000);
    const read = (token: string) =>
      h.client(token).GET('/v1/media/{mediaId}', { params: { path: { mediaId: mine } } });
    expect((await read('household-owner')).response.status).toBe(200);
    expect((await read('staff-admin')).response.status).toBe(404);
    // Another person's file, or a file for a template's BOQ, is refused.
    const theirs = await csvUpload('org-owner');
    const refused = await make({ rows: rowsOf(BOQ.slice(0, 1)), sourceMediaId: theirs });
    expect(refused.error?.error.code).toBe('BOQ_SOURCE_INVALID');
    expect((await make({ templateKey: 'boq.bathroom', sourceMediaId: mine })).response.status).toBe(
      422,
    );
  });
});

// ── TD-02 review: lineage under lock, manual edits, discard, erasure, refusals ────────────────────

describe('the cart’s lineage stays its lines’ units (B8, B10)', () => {
  const tile = (quantity: string, room: string, line: number) =>
    sourced(
      { item: 'Grey floor tile TILE-600-GRY', quantity, unit: 'boxes', room },
      { sheet: 'Flat', line },
    );
  const cartRows = (id: string, rowNos?: number[]) =>
    buyer().POST('/v1/boqs/{id}/cart', {
      ...path(id),
      body: { city: 'Bengaluru', ...(rowNos ? { rowNos } : {}) } as never,
    });
  const lineOf = async (variantId: string) =>
    (
      await h.service.db
        .select()
        .from(commerceCartLines)
        .where(eq(commerceCartLines.variantId, variantId))
    )[0];
  const sourcesOf = async (lineId: string | undefined) =>
    lineId
      ? (
          await h.service.db
            .select()
            .from(commerceCartSources)
            .where(eq(commerceCartSources.cartLineId, lineId))
        )
          .map((s) => [s.rowNo, s.quantity])
          .sort((a, b) => a[0]! - b[0]!)
      : [];
  const setLine = (variantId: string, quantity: number) =>
    m.customer().PUT('/v1/cart/lines/{variantId}', {
      params: { path: { variantId } },
      body: { quantity, city: 'Bengaluru' },
    });

  it('sums rows carted apart, drops a row held back, and moves a row matched again', async () => {
    const set = await m.market();
    const boq = await made({ rows: [tile('12', 'Bathroom', 2), tile('8', 'Kitchen', 3)] });
    // Row by row: the line holds both rows, not the last one alone.
    await cartRows(boq.id, [1]);
    await cartRows(boq.id, [2]);
    let tiles = await lineOf(set.tiles);
    expect(tiles?.quantity).toBe(20);
    expect(await sourcesOf(tiles?.id)).toEqual([
      [1, 12],
      [2, 8],
    ]);
    // Row 2's unit no longer converts: carted again, it leaves the line with its units.
    await correct(boq.id, 2, { unit: 'rft' });
    const again = await cartRows(boq.id);
    expect(again.data?.skipped).toEqual([{ rowNo: 2, code: 'unit_unclear' }]);
    tiles = await lineOf(set.tiles);
    expect(tiles?.quantity).toBe(12);
    expect(await sourcesOf(tiles?.id)).toEqual([[1, 12]]);
    // Row 1 matched to the adhesive: the tile line it leaves goes, the adhesive line takes it.
    await buyer().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 1 } },
      body: { variantId: set.adhesive },
    });
    await cartRows(boq.id);
    expect(await lineOf(set.tiles)).toBeUndefined();
    const adhesive = await lineOf(set.adhesive);
    expect(adhesive?.quantity).toBe(12);
    expect(await sourcesOf(adhesive?.id)).toEqual([[1, 12]]);
  });

  it('trims the newest sources below a manual quantity, keeps units above them as the buyer’s, and never freezes a drift', async () => {
    const set = await m.market();
    const boq = await made({ rows: [tile('6', 'Bathroom', 2), tile('4', 'Kitchen', 3)] });
    await cartRows(boq.id);
    // The buyer lowers the line to 7: the newest source (row 2) gives way first.
    expect((await setLine(set.tiles, 7)).response.status).toBe(200);
    let tiles = await lineOf(set.tiles);
    expect(await sourcesOf(tiles?.id)).toEqual([
      [1, 6],
      [2, 1],
    ]);
    // Raised to 9: two units of the buyer's own, without a source.
    await setLine(set.tiles, 9);
    tiles = await lineOf(set.tiles);
    expect(await sourcesOf(tiles?.id)).toEqual([
      [1, 6],
      [2, 1],
    ]);
    // A line that holds fewer units than its rows (written past the cart) is never frozen.
    await h.service.db
      .update(commerceCartLines)
      .set({ quantity: 3 })
      .where(eq(commerceCartLines.id, tiles!.id));
    const drifted = await m.customer().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT },
    });
    expect(drifted.response.status).toBe(409);
    expect(drifted.error).toMatchObject({ error: { code: 'CART_LINEAGE_INVALID' } });
    await setLine(set.tiles, 9);
    const placed = await m.checkOut();
    const [order] = placed.checkout.orders;
    const line = (await m.order(order!.id)).lines[0]!;
    expect(line.quantity).toBe(9);
    expect(line.sources).toEqual([
      { boqId: boq.id, rowNo: 1, quantity: 6 },
      { boqId: boq.id, rowNo: 2, quantity: 1 },
    ]);
  });

  it('adds two BOQs onto one line at once without losing units (cart lock)', async () => {
    const set = await m.market();
    const first = await made({ rows: [tile('5', 'Bathroom', 2)] });
    const second = await made({ rows: [tile('7', 'Kitchen', 2)] });
    const [a, b] = await Promise.all([cartRows(first.id), cartRows(second.id)]);
    expect([a.response.status, b.response.status]).toEqual([200, 200]);
    const tiles = await lineOf(set.tiles);
    expect(tiles?.quantity).toBe(12);
    const both = await h.service.db
      .select()
      .from(commerceCartSources)
      .where(eq(commerceCartSources.cartLineId, tiles!.id));
    expect(both.map((s) => s.quantity).sort((x, y) => x - y)).toEqual([5, 7]);
  });

  it('matches a heading once given its quantity, and keeps its row into the order', async () => {
    const set = await m.market();
    const boq = await made({
      rows: [sourced({ item: 'Grey floor tile TILE-600-GRY' }, { sheet: 'Flat', line: 2 })],
    });
    expect(boq.rows[0]).toMatchObject({ review: ['heading'], match: { status: 'unmatched' } });
    const filled = await correct(boq.id, 1, { quantity: '4', unit: 'boxes' });
    expect(filled.data?.rows[0]).toMatchObject({
      review: [],
      match: { status: 'matched', source: 'sku', variantId: set.tiles },
      cartQuantity: 4,
    });
    await cartRows(boq.id);
    const placed = await m.checkOut();
    await m.pay(placed.checkout);
    const order = await m.order(placed.checkout.orders[0]!.id);
    expect(order.lines[0]?.sources).toEqual([{ boqId: boq.id, rowNo: 1, quantity: 4 }]);
    // The seller never sees the buyer's BOQ rows, in Seller Hub or through its API.
    const seller = await m.seller().GET('/v1/orgs/{orgId}/seller-orders/{id}', {
      params: { path: { orgId: SELLER, id: order.id } },
    });
    expect(seller.response.status).toBe(200);
    expect(JSON.stringify(seller.data)).not.toMatch(/boqSources|"sources"|boq_/);
    const viaApi = apiOrderOut({ ...order, placeOfSupply: order.siteStateCode } as never);
    expect(JSON.stringify(viaApi)).not.toMatch(/sources|boq_/);
  });
});

describe('a BOQ’s file, discard and erasure (B6, data rights)', () => {
  async function upload(token: string, text: string) {
    const bytes = new TextEncoder().encode(text);
    const signed = await h.client(token).POST('/v1/media/uploads', {
      body: { purpose: 'boq_source', contentType: 'text/csv', sizeBytes: bytes.byteLength },
    });
    expect(signed.response.status, JSON.stringify(signed.error)).toBe(201);
    const id = signed.data!.id;
    const [row] = await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, id));
    h.mediaStore.upload(row!.storageKey, bytes, 'text/csv');
    const done = await h.client(token).POST('/v1/media/{mediaId}/complete', {
      params: { path: { mediaId: id } },
    });
    return { id, status: done.response.status, error: done.error };
  }
  const mediaRow = async (id: string) =>
    (await h.service.db.select().from(mediaObjects).where(eq(mediaObjects.id, id)))[0];

  it('refuses a file with markup anywhere in it, and a file another BOQ keeps', async () => {
    const page = await upload(
      'household-owner',
      'item,quantity\nTile,4\n<script>alert(1)</script>\n',
    );
    expect(page.status).toBe(422);
    expect(page.error).toMatchObject({ error: { code: 'MEDIA_MISMATCH' } });
    await seedCatalogue();
    const file = await upload('household-owner', 'item,quantity\nTile,4\n');
    await made({ rows: rowsOf(BOQ.slice(0, 1)), sourceMediaId: file.id });
    const twice = await make({ rows: rowsOf(BOQ.slice(0, 1)), sourceMediaId: file.id });
    expect(twice.response.status).toBe(409);
    expect(twice.error).toMatchObject({ error: { code: 'BOQ_SOURCE_TAKEN' } });
  });

  it('lets the file go and the rows leave the cart’s lineage when the BOQ is discarded', async () => {
    const set = await m.market();
    const file = await upload('household-owner', 'item,quantity\nTile,4\n');
    const boq = await made({
      rows: [
        sourced(
          { item: 'Grey floor tile TILE-600-GRY', quantity: '3', unit: 'boxes' },
          { sheet: null, line: 2 },
        ),
      ],
      sourceMediaId: file.id,
    });
    await buyer().POST('/v1/boqs/{id}/cart', { ...path(boq.id), body: { city: 'Bengaluru' } });
    expect((await buyer().DELETE('/v1/boqs/{id}', path(boq.id))).response.status).toBe(204);
    expect((await mediaRow(file.id))?.expiresAt?.getTime()).toBe(h.clock.now().getTime());
    expect(
      await h.service.db
        .select()
        .from(commerceCartSources)
        .where(eq(commerceCartSources.boqId, boq.id)),
    ).toEqual([]);
    // The line stays in the cart, as the notice says.
    const [line] = await h.service.db
      .select()
      .from(commerceCartLines)
      .where(eq(commerceCartLines.variantId, set.tiles));
    expect(line?.quantity).toBe(3);
  });

  it('exports and erases a buyer’s BOQs with their corrections, cart sources and files', async () => {
    await m.market();
    const file = await upload('household-owner', 'item,quantity\nTile,4\n');
    const boq = await made({
      rows: [
        sourced(
          { item: 'Grey floor tile TILE-600-GRY', quantity: '3', unit: 'boxes', room: 'Hall' },
          { sheet: null, line: 2 },
        ),
      ],
      sourceMediaId: file.id,
    });
    await correct(boq.id, 1, { room: 'Living room' });
    await buyer().POST('/v1/boqs/{id}/cart', { ...path(boq.id), body: { city: 'Bengaluru' } });
    const commerce = commercePersonalData({ db: h.service.db, clock: h.clock });
    const records = await commerce.export(CUSTOMER);
    expect(records.boq_corrections).toHaveLength(1);
    const context = { requestId: 'dsr_01M4T0000000000000000TD02R1', at: h.clock.now() };
    await commerce.erase(CUSTOMER, context);
    for (const table of [commerceBoqImports, commerceBoqCorrections, commerceCartSources]) {
      expect(await h.service.db.select().from(table)).toEqual([]);
    }
    await mediaPersonalData({ db: h.service.db, clock: h.clock, store: h.mediaStore }).erase(
      CUSTOMER,
      context,
    );
    const gone = await mediaRow(file.id);
    expect(gone === undefined || gone.status === 'deleted').toBe(true);
  });

  it('keeps another buyer out of a BOQ’s batches and corrections', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 1)), expectedRows: 2 });
    const other = h.client('org-owner');
    const rows = await other.POST('/v1/boqs/{id}/rows', {
      ...path(boq.id),
      body: { fromRowNo: 2, rows: [{ item: 'Tile', quantity: '1' }] } as never,
    });
    expect(rows.response.status).toBe(404);
    const fix = await other.POST('/v1/boqs/{id}/rows/{rowNo}/corrections', {
      params: { path: { id: boq.id, rowNo: 1 } },
      body: { quantity: '2' },
    });
    expect(fix.response.status).toBe(404);
  });
});

// Last in the file: the limit's window outlives h.reset(), so no assist may follow it.
describe('the AI assist’s rate limit (R2-70, AI-2)', () => {
  const BOQ_ASSISTS_PER_HOUR = 30;
  it('takes 30 assists an hour from one person, then 429, and counts each person apart', async () => {
    await seedCatalogue();
    const boq = await made({ rows: rowsOf(BOQ.slice(0, 1)) });
    // Earlier tests in this file asked for assists within the hour too: they count.
    const statuses: number[] = [];
    for (let n = 1; n <= BOQ_ASSISTS_PER_HOUR + 1; n += 1) {
      statuses.push((await buyer().POST('/v1/boqs/{id}/assist', path(boq.id))).response.status);
    }
    const answered = statuses.filter((s) => s !== 429).length;
    // Two assists earlier in the file: 28 to 30 answered here, the rest refused.
    expect(answered).toBeLessThanOrEqual(BOQ_ASSISTS_PER_HOUR);
    expect(answered).toBeGreaterThanOrEqual(BOQ_ASSISTS_PER_HOUR - 2);
    expect(statuses.at(-1)).toBe(429);
    // Another person's own limit: their answer is the BOQ's absence, not the buyer's limit.
    const other = await h.client('org-owner').POST('/v1/boqs/{id}/assist', path(boq.id));
    expect(other.response.status).toBe(404);
  });
});
