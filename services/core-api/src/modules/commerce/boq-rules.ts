// BOQ imports' pure rules (docs/design/boq.md): the machine, the rows' limits, matching a row to a
// catalogue variant (§5), converting its quantity to what is sold (B4) and checking the AI's
// answer (B3). Pure, so tested without a database. Arithmetic on quantities is exact (BigInt).
import { AppError, stateMachine } from '@platform/kernel';
import type { BoqRowSource, ReviewFlag } from './boq-source-rules';

export const BOQ_STATUSES = ['review', 'carted', 'discarded'] as const;
export type BoqStatus = (typeof BOQ_STATUSES)[number];
export const BOQ_SOURCES = ['upload', 'template', 'board'] as const;
export type BoqSource = (typeof BOQ_SOURCES)[number];
export const MATCH_STATUSES = ['matched', 'ambiguous', 'unmatched', 'left_out'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];
export const MATCH_SOURCES = ['sku', 'rules', 'ai', 'buyer'] as const;
export type MatchSource = (typeof MATCH_SOURCES)[number];
export const CONVERSIONS = ['converted', 'as_given', 'unit_unclear'] as const;
export type Conversion = (typeof CONVERSIONS)[number];

/** §3: every move audits; a carted BOQ changed again goes back to review. */
export const BOQ = stateMachine<BoqStatus>('boq', {
  review: ['review', 'carted', 'discarded'],
  carted: ['review', 'carted', 'discarded'],
  discarded: [],
});

/** B1, Q3. */
export const MAX_BOQ_ROWS = 200;
/** A BOQ's name at most, in characters (§4). */
export const MAX_BOQ_NAME = 80;
/**
 * The database's bound on a BOQ's rows (adaptability.md §7, R3-31): `commerce.boq.max_rows` moves
 * within it (its default is the 200 above); the routes take up to it.
 */
export const BOQ_ROWS_CEILING = 1_000;
/** §7: a buyer keeps at most this many BOQs (409 `BOQ_LIMIT`). */
export const MAX_LIVE_BOQS = 50;
/** §5.2: the significant words a row is searched and scored by. */
export const MAX_ROW_WORDS = 8;
/** §2: the candidates kept on a row; §5.5: those offered to the AI. */
export const MAX_ROW_CANDIDATES = 5;
export const MAX_AI_CANDIDATES = 10;
/** §5.4, in basis points of a score of 1. */
export const MATCH_AT = 6_000;
export const MATCH_LEAD = 1_500;
export const CANDIDATE_AT = 3_000;
export const SIZE_BONUS = 2_500;
export const SIZE_PENALTY = 2_500;
/** Q2: the calculators' default wastage (calculators.ts DEFAULT_WASTAGE), in basis points. */
export const TILE_WASTAGE_BPS = 1_000;
export const PAINT_WASTAGE_BPS = 0;

/**
 * A row as the buyer gives it (a CSV line, a sheet's row, a template's row, a board's item). A row
 * read from a file carries its `source` (TD-02, boq-source-rules.ts); only such a row may come
 * without a quantity, as a heading or a quantity written ambiguously, for the buyer to review.
 */
export interface BoqRowInput {
  item: string;
  size?: string | null | undefined;
  /** A positive decimal as given, e.g. `120.5`. */
  quantity?: string | null | undefined;
  unit?: string | null | undefined;
  room?: string | null | undefined;
  source?: BoqRowSource | null | undefined;
}

export interface BoqAiCall {
  callId: string;
  model: string;
  promptVersion: string;
}

export interface BoqMatch {
  status: MatchStatus;
  variantId: string | null;
  source: MatchSource | null;
  /** The buyer accepted it (B2): an `ai` match is labelled until then. */
  confirmed: boolean;
  /** Up to five variant ids, best first. */
  candidates: string[];
  ai: BoqAiCall | null;
}

/**
 * A row as kept (§2, B1). `rowNo` is its stable source id (TD-02): never renumbered, carried by
 * the cart's sources and frozen into order lines. `item` to `room` are the values in force: as
 * read, or as last corrected (the corrections' history keeps each change, and `source.cells`
 * what was written). Rows kept before TD-02 have no `source`, `review` or `conversionDetail`.
 */
export interface BoqRow {
  rowNo: number;
  item: string;
  size: string | null;
  /** Null while the quantity waits for the buyer's review (a heading, an ambiguous decimal). */
  quantity: string | null;
  unit: string | null;
  room: string | null;
  source?: BoqRowSource | null;
  /** What the buyer is asked to review; a blocking flag keeps the row out of the cart. */
  review?: ReviewFlag[];
  match: BoqMatch;
  /** What goes in the cart (B4); null while nothing is matched. */
  cartQuantity: number | null;
  conversion: Conversion | null;
  /** How `cartQuantity` was worked out (TD-02): shown on the row; null when not converted. */
  conversionDetail?: ConversionDetail | null;
}

/** A catalogue variant as matching and conversion read it (Catalogue's `boqCandidates`). */
export interface BoqVariant {
  variantId: string;
  sku: string;
  productId: string;
  productSlug: string;
  title: string;
  brand: string;
  /** The product's category and its ancestors' names. */
  categoryNames: string[];
  /** The product's attributes with the variant's over them. */
  attributes: Record<string, unknown>;
  /** Each attribute's unit, where its definition has one (`mm`, `l`, `sqft`). */
  attributeUnits: Record<string, string>;
  /** The area one box or roll covers (B4); null when the category has none. */
  coverage: { per: string; unit: 'sqft' | 'sqm'; container: 'box' | 'roll' } | null;
  /** Litres in one pack of paint; null when not known. */
  packLitres: string | null;
}

const invalid = (message: string) => new AppError('BOQ_INVALID', 422, message);
const DECIMAL = /^\d{1,9}(\.\d{1,4})?$/;

/**
 * B1: 1–200 rows by default (`commerce.boq.max_rows`), each an item and a positive quantity; a row
 * read from a file may instead leave its quantity to review (TD-02, `readRowInput`). `firstRowNo`
 * numbers the messages of a batch after the first (§4, resumable batches).
 */
export function checkBoqRows(
  rows: readonly BoqRowInput[],
  maxRows = MAX_BOQ_ROWS,
  firstRowNo = 1,
): void {
  if (rows.length === 0 || rows.length > maxRows) {
    throw invalid(`A BOQ has 1 to ${maxRows} rows.`);
  }
  rows.forEach((row, i) => {
    const rowNo = firstRowNo + i;
    if (!row.item.trim()) throw invalid(`Row ${rowNo}: say what the item is.`);
    const given = row.quantity?.trim();
    if (given ? !ratioOf(given) : !row.source) {
      throw invalid(`Row ${rowNo}: give a quantity above zero.`);
    }
  });
}

// ── Exact fractions ────────────────────────────────────────────────────────────────────────────

interface Ratio {
  num: bigint;
  den: bigint;
}

/** A positive decimal (at most 4 decimals) as a fraction; null otherwise. */
export function ratioOf(value: string | null | undefined): Ratio | null {
  const text = value?.trim() ?? '';
  if (!DECIMAL.test(text)) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  const ratio = { num: BigInt(whole + fraction), den: 10n ** BigInt(fraction.length) };
  return ratio.num > 0n ? ratio : null;
}

const mul = (...parts: Ratio[]): Ratio =>
  parts.reduce((a, b) => ({ num: a.num * b.num, den: a.den * b.den }), { num: 1n, den: 1n });
const div = (a: Ratio, b: Ratio): Ratio => ({ num: a.num * b.den, den: a.den * b.num });
const ceil = (r: Ratio): number => Number((r.num + r.den - 1n) / r.den);
/** One square foot is exactly 0.09290304 m². */
const SQFT_IN_SQM: Ratio = { num: 9_290_304n, den: 100_000_000n };
const sqm = (area: Ratio, unit: 'sqft' | 'sqm') =>
  unit === 'sqft' ? mul(area, SQFT_IN_SQM) : area;
const plusWastage = (bps: number): Ratio => ({ num: 10_000n + BigInt(bps), den: 10_000n });

// ── Words and sizes (§5.2, §5.3) ───────────────────────────────────────────────────────────────

const STOP_WORDS = new Set(
  (
    'and the for with from into over per each all any are its this that make made type size ' +
    'item items qty quantity nos pcs set sets box boxes bag bags roll rolls pack packs unit units ' +
    'supply supplying providing provide fixing fixed laying including include etc approved ' +
    'equivalent similar brand model colour color grade quality required good new best room area ' +
    'sqft sqm sft ltr ltrs litre litres liter liters mtr mtrs inch inches feet'
  ).split(' '),
);

/** A word's plain form, so `tiles` finds `tile` and `brushes` finds `brush`. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ss|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Every word of the text: lower-cased letters, 3 or more, as stems. */
const allWords = (text: string): string[] =>
  (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/\p{L}{3,}/gu) ?? []
  ).map(stem);

/** §5.2: the row's significant words, once each, stop words removed, the first eight only. */
export const wordsOf = (text: string): string[] =>
  [...new Set(allWords(text).filter((w) => !STOP_WORDS.has(w)))].slice(0, MAX_ROW_WORDS);

/** Case, spaces and punctuation do not count: `600 × 600 mm` is `600x600mm`. */
export const normaliseSize = (value: string): string =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[×*]/g, 'x')
    .replace(/[^\p{L}\p{N}.]+/gu, '')
    .replace(/(\d)(?:ltrs?|litres?|liters?|lt)$/, '$1l')
    .replace(/(\d)kgs$/, '$1kg')
    .replace(/(\d)(?:mtrs?|metres?|meters?)$/, '$1m');

const SIZE_IN_TEXT =
  /\d+(?:\.\d+)?\s*(?:[x×*]\s*\d+(?:\.\d+)?\s*)*(?:mm|cm|kg|ltrs?|litres?|l|m)\b/i;

/** The row's size: its own column, else a size written in the item (`tile 600x600 mm`). */
export function sizeOf(row: Pick<BoqRowInput, 'item' | 'size'>): string | null {
  const given = row.size?.trim();
  if (given) return normaliseSize(given) || null;
  const found = row.item.match(SIZE_IN_TEXT)?.[0];
  return found ? normaliseSize(found) : null;
}

/** Two sizes agree when equal, or when one names no unit and their numbers are equal. */
function sameSize(a: string, b: string): boolean {
  if (a === b) return true;
  const core = (s: string) => s.replace(/\p{L}+$/u, '');
  const unitless = (s: string) => core(s) === s;
  return /\d/.test(a) && core(a) === core(b) && (unitless(a) || unitless(b));
}

const texts = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(texts)
    : typeof value === 'string' || typeof value === 'number'
      ? [String(value)]
      : [];

/** The variant's attribute values as sizes, with and without their units. */
function sizesOf(variant: BoqVariant): string[] {
  return Object.entries(variant.attributes).flatMap(([key, value]) =>
    texts(value).flatMap((text) => {
      const unit = variant.attributeUnits[key];
      return [normaliseSize(text), ...(unit ? [normaliseSize(`${text}${unit}`)] : [])];
    }),
  );
}

/** The words a variant is known by: its title, brand, categories and attribute values. */
const vocabularyOf = (variant: BoqVariant): Set<string> =>
  new Set(
    allWords(
      [
        variant.title,
        variant.brand,
        ...variant.categoryNames,
        ...Object.values(variant.attributes).flatMap(texts),
      ].join(' '),
    ),
  );

/** §5.3: the share of the row's words the variant has, with the size's bonus or penalty (bps). */
export function scoreOf(
  words: readonly string[],
  size: string | null,
  variant: BoqVariant,
): number {
  if (words.length === 0) return 0;
  const known = vocabularyOf(variant);
  const found = words.filter((w) => known.has(w)).length;
  let score = Math.round((found * 10_000) / words.length);
  if (size) score += sizesOf(variant).some((s) => sameSize(size, s)) ? SIZE_BONUS : -SIZE_PENALTY;
  return score;
}

export interface Scored {
  variant: BoqVariant;
  score: number;
}

/** The candidates scored for the row, best first (ties keep Catalogue's order). */
export function rank(row: Pick<BoqRowInput, 'item' | 'size'>, variants: readonly BoqVariant[]) {
  const words = wordsOf(row.item);
  const size = sizeOf(row);
  return variants
    .map((variant) => ({ variant, score: scoreOf(words, size, variant) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** §5.4: matched, ambiguous with its top five, or unmatched. */
export function decide(
  ranked: readonly Scored[],
): Pick<BoqMatch, 'status' | 'variantId' | 'candidates'> {
  const [best, next] = ranked;
  const top = ranked.slice(0, MAX_ROW_CANDIDATES).map((s) => s.variant.variantId);
  if (!best || best.score < CANDIDATE_AT)
    return { status: 'unmatched', variantId: null, candidates: top };
  if (best.score >= MATCH_AT && best.score - (next?.score ?? 0) >= MATCH_LEAD) {
    return { status: 'matched', variantId: best.variant.variantId, candidates: top };
  }
  const close = ranked.filter((s) => s.score >= CANDIDATE_AT).slice(0, MAX_ROW_CANDIDATES);
  return {
    status: 'ambiguous',
    variantId: null,
    candidates: close.map((s) => s.variant.variantId),
  };
}

/** §5.1: the item's words that look like SKUs (a digit or a hyphen in them), upper-cased. */
export const skuTokens = (item: string): string[] => [
  ...new Set(
    item
      .toUpperCase()
      .split(/[^A-Z0-9-]+/)
      .filter((t) => /^[A-Z0-9][A-Z0-9-]{2,39}$/.test(t) && /[\d-]/.test(t)),
  ),
];

// ── B4: what is sold ───────────────────────────────────────────────────────────────────────────

const unitKey = (unit: string | null | undefined) =>
  (unit ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const SQFT = new Set(['sqft', 'sft', 'sqfeet', 'sqfoot', 'ft2', 'sf']);
const SQM = new Set([
  'sqm',
  'm2',
  'sqmt',
  'sqmtr',
  'sqmtrs',
  'sqmeter',
  'sqmetre',
  'sqmeters',
  'sqmetres',
]);
const LITRES = new Set(['l', 'lt', 'ltr', 'ltrs', 'lit', 'litre', 'litres', 'liter', 'liters']);
const COUNTS = new Set(
  (
    'pcs pc piece pieces nos no number numbers each ea box boxes bag bags roll rolls set sets ' +
    'pack packs unit units pair pairs'
  ).split(' '),
);

/** The wastage added to areas and to litres, in basis points (settings; Q2's by default). */
export interface Wastage {
  tileBps: number;
  paintBps: number;
}
const CALCULATOR_WASTAGE: Wastage = { tileBps: TILE_WASTAGE_BPS, paintBps: PAINT_WASTAGE_BPS };

/** B4: the row's quantity in the variant's selling unit, and how it was had. */
export function convert(
  row: Pick<BoqRowInput, 'quantity' | 'unit'>,
  variant: Pick<BoqVariant, 'coverage' | 'packLitres'>,
  wastage: Wastage = CALCULATOR_WASTAGE,
): { cartQuantity: number; conversion: Conversion } {
  const quantity = ratioOf(row.quantity) ?? { num: 1n, den: 1n };
  const unit = unitKey(row.unit);
  const asGiven = (conversion: Conversion) => ({ cartQuantity: ceil(quantity), conversion });
  if (COUNTS.has(unit)) return asGiven('as_given');
  const area = SQFT.has(unit) ? 'sqft' : SQM.has(unit) ? 'sqm' : null;
  const per = ratioOf(variant.coverage?.per);
  if (area && variant.coverage && per) {
    const needed = mul(sqm(quantity, area), plusWastage(wastage.tileBps));
    return {
      cartQuantity: ceil(div(needed, sqm(per, variant.coverage.unit))),
      conversion: 'converted',
    };
  }
  const pack = ratioOf(variant.packLitres);
  if (LITRES.has(unit) && pack) {
    const litres = mul(quantity, plusWastage(wastage.paintBps));
    return { cartQuantity: ceil(div(litres, pack)), conversion: 'converted' };
  }
  return asGiven('unit_unclear');
}

/**
 * TD-02: how a row's quantity became what is sold, for the row to show: the basis, the wastage
 * added, one box's or roll's coverage or one pack's litres, and the exact number of them before
 * rounding up (two decimals, rounded up, so it never reads below what is needed).
 */
export interface ConversionDetail {
  basis: 'area' | 'litres' | 'count' | 'unknown';
  wastageBps: number;
  per: string | null;
  perUnit: 'sqft' | 'sqm' | 'l' | null;
  container: 'box' | 'roll' | 'pack' | null;
  exact: string;
}

/** A positive fraction to two decimals, rounded up: `11.71`. */
function decimal2(r: Ratio): string {
  const hundredths = (r.num * 100n + r.den - 1n) / r.den;
  const whole = hundredths / 100n;
  const cents = String(hundredths % 100n).padStart(2, '0');
  return `${whole}.${cents}`;
}

/** B4's working for `convert`'s answer, by the same rules (TD-02, boq.md §5.6). */
export function conversionDetail(
  row: Pick<BoqRowInput, 'quantity' | 'unit'>,
  variant: Pick<BoqVariant, 'coverage' | 'packLitres'>,
  wastage: Wastage = CALCULATOR_WASTAGE,
): ConversionDetail {
  const quantity = ratioOf(row.quantity) ?? { num: 1n, den: 1n };
  const unit = unitKey(row.unit);
  const plain = (basis: 'count' | 'unknown'): ConversionDetail => ({
    basis,
    wastageBps: 0,
    per: null,
    perUnit: null,
    container: null,
    exact: decimal2(quantity),
  });
  if (COUNTS.has(unit)) return plain('count');
  const area = SQFT.has(unit) ? 'sqft' : SQM.has(unit) ? 'sqm' : null;
  const per = ratioOf(variant.coverage?.per);
  if (area && variant.coverage && per) {
    const needed = mul(sqm(quantity, area), plusWastage(wastage.tileBps));
    return {
      basis: 'area',
      wastageBps: wastage.tileBps,
      per: variant.coverage.per,
      perUnit: variant.coverage.unit,
      container: variant.coverage.container,
      exact: decimal2(div(needed, sqm(per, variant.coverage.unit))),
    };
  }
  const pack = ratioOf(variant.packLitres);
  if (LITRES.has(unit) && pack) {
    return {
      basis: 'litres',
      wastageBps: wastage.paintBps,
      per: variant.packLitres,
      perUnit: 'l',
      container: 'pack',
      exact: decimal2(div(mul(quantity, plusWastage(wastage.paintBps)), pack)),
    };
  }
  return plain('unknown');
}

// ── B3: the AI's answer ────────────────────────────────────────────────────────────────────────

/** A row as the AI is given it: the item's words, size and unit, and keyed candidates. */
export interface AiRow {
  rowNo: number;
  item: string;
  size: string | null;
  unit: string | null;
  candidates: { key: string; title: string; brand: string; size: string | null }[];
}

/**
 * B3: each answered row's chosen candidate key (or null), or null for the whole answer when it
 * names a row it was not asked about, a row twice, or a candidate that row was not offered.
 */
export function aiChoices(
  asked: readonly AiRow[],
  answer: { rows: readonly { rowNo: number; candidate: string | null }[] },
): Map<number, string | null> | null {
  const offered = new Map(asked.map((r) => [r.rowNo, new Set(r.candidates.map((c) => c.key))]));
  const out = new Map<number, string | null>();
  for (const { rowNo, candidate } of answer.rows) {
    const keys = offered.get(rowNo);
    if (!keys || out.has(rowNo) || (candidate !== null && !keys.has(candidate))) return null;
    out.set(rowNo, candidate);
  }
  return out;
}
