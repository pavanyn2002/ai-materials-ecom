// Seller Hub's bulk upload (docs/design/seller-hub.md §4.1, S4, S5): each row matched to exactly
// one canonical variant, by SKU, then GTIN, then brand and model narrowed by the row's attribute
// cells, and the matched rows written as one R1-12 sync file. Nothing is guessed: anything other
// than one variant is reported with its reason. Pure, so tested without a database.

/** A catalogue variant as matching needs it. */
export interface CanonicalVariant {
  variantId: string;
  sku: string;
  gtin: string | null;
  productId: string;
  title: string;
  brand: string;
  /** The product's or the variant's `model` attribute, when its category has one. */
  model: string | null;
  attributes: Record<string, unknown>;
  categoryId: string;
  /** The category and its ancestors, nearest first. */
  categoryPath: string[];
  /** An active variant of a product that is not archived. */
  available: boolean;
}

/** The offer's cells, as R1-12's file sync reads them (offers.md §4); checked there. */
export interface OfferCells {
  price: string;
  mrp?: string | undefined;
  stock?: string | undefined;
  leadDays?: string | undefined;
  minQuantity?: string | undefined;
  maxQuantity?: string | undefined;
  unit?: string | undefined;
  lowStockAt?: string | undefined;
  status?: string | undefined;
}

export interface UploadRow extends OfferCells {
  /** The seller's own line number, the header being line 1. */
  line: number;
  /** The seller's own code: echoed back, never matched. */
  sellerSku?: string | undefined;
  sku?: string | undefined;
  gtin?: string | undefined;
  brand?: string | undefined;
  model?: string | undefined;
  /** Variant attribute cells by key, e.g. `size`: they choose among a product's variants. */
  attributes: Record<string, string>;
  locationCode: string;
}

export interface RowProblem {
  field: string;
  code: string;
  message: string;
}

export type MatchedBy = 'sku' | 'gtin' | 'brand_model';

export type MatchOutcome =
  | { kind: 'matched'; by: MatchedBy; variant: CanonicalVariant }
  /** One variant found, but the row may not have it. */
  | { kind: 'refused'; by: MatchedBy; variant: CanonicalVariant; problems: RowProblem[] }
  | { kind: 'unmatched'; problems: RowProblem[] };

/** Case, spaces and punctuation do not count: `600 × 600 mm` is `600x600mm`. */
export const normalise = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(/[^\p{L}\p{N}.]+/gu, '');

const GTIN = /^(\d{8}|\d{12}|\d{13}|\d{14})$/;

/** A GTIN's digits (spaces and hyphens dropped), or null when it is not 8, 12, 13 or 14 digits. */
export function gtinOf(raw: string): string | null {
  const digits = raw.replace(/[\s-]+/g, '');
  return GTIN.test(digits) ? digits : null;
}

const skuOf = (raw: string | undefined) => raw?.trim().toUpperCase() || undefined;
const text = (raw: string | undefined) => raw?.trim() || undefined;

export interface CandidateIndex {
  bySku: Map<string, CanonicalVariant>;
  byGtin: Map<string, CanonicalVariant[]>;
  byBrand: Map<string, CanonicalVariant[]>;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) =>
  map.set(key, [...(map.get(key) ?? []), value]);

export function indexCandidates(candidates: readonly CanonicalVariant[]): CandidateIndex {
  const index: CandidateIndex = { bySku: new Map(), byGtin: new Map(), byBrand: new Map() };
  for (const variant of candidates) {
    index.bySku.set(variant.sku, variant);
    if (variant.gtin) push(index.byGtin, variant.gtin, variant);
    if (variant.brand.trim()) push(index.byBrand, normalise(variant.brand), variant);
  }
  return index;
}

/**
 * What to ask the catalogue for: every SKU, readable GTIN and brand the rows give. Brands come
 * normalised (`normalise`), as the catalogue compares them.
 */
export function lookupKeys(rows: readonly UploadRow[]): {
  skus: string[];
  gtins: string[];
  brands: string[];
} {
  const skus = new Set<string>();
  const gtins = new Set<string>();
  const brands = new Set<string>();
  for (const row of rows) {
    const sku = skuOf(row.sku);
    if (sku) skus.add(sku);
    const gtin = row.gtin ? gtinOf(row.gtin) : null;
    if (gtin) gtins.add(gtin);
    const brand = text(row.brand);
    if (brand && text(row.model)) brands.add(normalise(brand));
  }
  return { skus: [...skus], gtins: [...gtins], brands: [...brands] };
}

/** Whether a variant's value equals a cell; a list attribute matches any of its values. */
function sameValue(value: unknown, cell: string): boolean {
  if (Array.isArray(value)) return value.some((item) => sameValue(item, cell));
  return value !== undefined && value !== null && normalise(String(value)) === normalise(cell);
}

/**
 * Keeps the variants the row's attribute cells agree with. A blank cell, or an attribute the
 * variant does not have, narrows nothing.
 */
export function narrow(
  candidates: readonly CanonicalVariant[],
  cells: Readonly<Record<string, string>>,
): CanonicalVariant[] {
  const given = Object.entries(cells).filter(([, cell]) => cell.trim() !== '');
  return candidates.filter((variant) =>
    given.every(
      ([key, cell]) => !(key in variant.attributes) || sameValue(variant.attributes[key], cell),
    ),
  );
}

/** The attributes on which these variants differ: the cells that would choose one. */
function differingKeys(candidates: readonly CanonicalVariant[]): string[] {
  const keys = new Set(candidates.flatMap((v) => Object.keys(v.attributes)));
  return [...keys]
    .filter(
      (key) => new Set(candidates.map((v) => normalise(String(v.attributes[key] ?? '')))).size > 1,
    )
    .sort();
}

function ambiguous(by: MatchedBy, candidates: readonly CanonicalVariant[]): RowProblem {
  const keys = differingKeys(candidates);
  const which = by === 'gtin' ? 'This barcode names' : 'This brand and model name';
  const fill = keys.length > 0 ? `fill ${keys.join(', ')} to choose one` : 'give the SKU';
  return {
    field: by === 'gtin' ? 'gtin' : 'model',
    code: 'ambiguous',
    message: `${which} ${candidates.length} variants of ${candidates[0]!.title}; ${fill}.`,
  };
}

/**
 * Whether the row's model names the variant: its model attribute or its title, with or without
 * the brand written in front on either side.
 */
const namesModel = (variant: CanonicalVariant, brand: string, model: string) => {
  const names = [variant.model, variant.title].filter((name): name is string => name !== null);
  const wanted = [normalise(model), normalise(`${brand} ${model}`)];
  return names.some((name) =>
    [normalise(name), normalise(`${brand} ${name}`)].some((n) => wanted.includes(n)),
  );
};

/** One variant from a list, or why not. Unavailable variants never match this way. */
function pick(
  by: MatchedBy,
  candidates: readonly CanonicalVariant[],
  cells: Readonly<Record<string, string>>,
): { variant: CanonicalVariant } | { problem: RowProblem } | undefined {
  const found = narrow(
    candidates.filter((v) => v.available),
    cells,
  );
  if (found.length === 1) return { variant: found[0]! };
  if (found.length > 1) return { problem: ambiguous(by, found) };
  return undefined;
}

/** S4: the row's one canonical variant, by SKU, then GTIN, then brand and model. */
export function matchRow(row: UploadRow, index: CandidateIndex): MatchOutcome {
  const problems: RowProblem[] = [];
  const sku = skuOf(row.sku);
  const gtinRaw = text(row.gtin);
  const gtin = gtinRaw ? gtinOf(gtinRaw) : null;
  if (gtinRaw && !gtin) {
    problems.push({
      field: 'gtin',
      code: 'gtin_invalid',
      message: 'A barcode (GTIN) is 8, 12, 13 or 14 digits.',
    });
  }
  const brand = text(row.brand);
  const model = text(row.model);
  if (!sku && !gtin && !(brand && model)) {
    problems.push({
      field: 'sku',
      code: 'no_keys',
      message: 'Give the SKU, the barcode (GTIN), or the brand and model.',
    });
    return { kind: 'unmatched', problems };
  }

  let found: { by: MatchedBy; variant: CanonicalVariant } | undefined;
  if (sku) {
    const variant = index.bySku.get(sku);
    if (variant) found = { by: 'sku', variant };
    else {
      problems.push({ field: 'sku', code: 'sku_unknown', message: `${sku} is not our SKU.` });
    }
  }
  if (!found && gtin) {
    const picked = pick('gtin', index.byGtin.get(gtin) ?? [], row.attributes);
    if (picked && 'variant' in picked) found = { by: 'gtin', variant: picked.variant };
    else if (picked) problems.push(picked.problem);
    else {
      problems.push({
        field: 'gtin',
        code: 'gtin_unknown',
        message: `No product of ours has the barcode ${gtin}.`,
      });
    }
  }
  if (!found && brand && model) {
    const named = (index.byBrand.get(normalise(brand)) ?? []).filter((v) =>
      namesModel(v, brand, model),
    );
    const picked = pick('brand_model', named, row.attributes);
    if (picked && 'variant' in picked) found = { by: 'brand_model', variant: picked.variant };
    else if (picked) problems.push(picked.problem);
    else {
      problems.push({
        field: 'model',
        code: 'no_match',
        message: `No product of ours is ${brand} ${model}${named.length > 0 ? ' with these details' : ''}.`,
      });
    }
  }
  if (!found) return { kind: 'unmatched', problems };

  const refusals: RowProblem[] = [];
  // A barcode beside the SKU must be the same product's, when the catalogue knows it.
  const byBarcode = found.by === 'sku' && gtin ? (index.byGtin.get(gtin) ?? []) : [];
  if (byBarcode.length > 0 && !byBarcode.some((v) => v.variantId === found.variant.variantId)) {
    refusals.push({
      field: 'gtin',
      code: 'keys_disagree',
      message: `The SKU is ${found.variant.title} but the barcode is another product; check the row.`,
    });
  }
  if (!found.variant.available) {
    refusals.push({
      field: 'sku',
      code: 'variant_unavailable',
      message: `${found.variant.sku} is discontinued or its product is archived.`,
    });
  }
  return refusals.length > 0
    ? { kind: 'refused', ...found, problems: refusals }
    : { kind: 'matched', ...found };
}

/** R1-12's file sync columns, in its own names (offers.md §4). */
const SYNC_HEADER = [
  'sku',
  'location_code',
  'price',
  'mrp',
  'stock',
  'lead_days',
  'min_quantity',
  'max_quantity',
  'unit',
  'low_stock_at',
  'status',
] as const;

/** A CSV cell, quoted when it holds a comma or a quote. */
export function csvCell(value: string): string {
  return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * The matched rows as one sync file, with the canonical SKU; row `i` is on line `i + 2`, which
 * maps the sync's results back to the seller's lines.
 */
export function syncFile(rows: readonly { row: UploadRow; sku: string }[]): string {
  const lines = rows.map(({ row, sku }) =>
    [
      sku,
      row.locationCode,
      row.price,
      row.mrp,
      row.stock,
      row.leadDays,
      row.minQuantity,
      row.maxQuantity,
      row.unit,
      row.lowStockAt,
      row.status,
    ]
      .map((cell) => csvCell((cell ?? '').trim()))
      .join(','),
  );
  return [SYNC_HEADER.join(','), ...lines].join('\n');
}
