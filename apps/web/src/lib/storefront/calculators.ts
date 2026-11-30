// Quantity calculators (docs/design/storefront.md SF4, §9 Q1): boxes of tiles for an area with its
// wastage, paint for an area and its coats, adhesive bags, grout. Each answers only from the
// catalogue facts it names and refuses, naming them, when one is missing. All arithmetic is exact
// fractions of integers (BigInt): the count is the smallest whole number that covers the need.
import { translator, type Locale } from '../../i18n/catalogue';
import { libShopCalculators } from '../../i18n/messages/lib-shop-calculators';
import type { Product, ProductDef, Variant } from './catalogue';
import { factOf } from './catalogue';

export type CalculatorKind = 'tiles' | 'paint' | 'adhesive' | 'grout';
export type AreaUnit = 'sqft' | 'sqm';

/** A positive fraction `num / den`. */
export interface Ratio {
  num: bigint;
  den: bigint;
}

const DECIMAL = /^\d{1,9}(\.\d{1,4})?$/;

/** A plain decimal (a number or its text, at most 4 decimals) as a fraction; null otherwise. */
export function decimalRatio(value: unknown): Ratio | null {
  const text =
    typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!DECIMAL.test(text)) return null;
  const [whole = '0', fraction = ''] = text.split('.');
  const ratio = { num: BigInt(whole + fraction), den: 10n ** BigInt(fraction.length) };
  return ratio.num > 0n ? ratio : null;
}

const mul = (...parts: Ratio[]): Ratio =>
  parts.reduce((a, b) => ({ num: a.num * b.num, den: a.den * b.den }), { num: 1n, den: 1n });
const div = (a: Ratio, b: Ratio): Ratio => ({ num: a.num * b.den, den: a.den * b.num });
const add = (a: Ratio, b: Ratio): Ratio => ({
  num: a.num * b.den + b.num * a.den,
  den: a.den * b.den,
});
const whole = (n: bigint): Ratio => ({ num: n, den: 1n });
/** The smallest whole number at or above a positive fraction. */
export const ceil = (r: Ratio): bigint => (r.num + r.den - 1n) / r.den;

/** One square foot is exactly 0.09290304 m² (one foot is 0.3048 m). */
const SQFT_IN_SQM: Ratio = { num: 9_290_304n, den: 100_000_000n };
export const toSqm = (area: Ratio, unit: AreaUnit): Ratio =>
  unit === 'sqft' ? mul(area, SQFT_IN_SQM) : area;

/** The unit of an area attribute, as Catalogue may hold it; null for anything else. */
export function areaUnitOf(unit: string | undefined): AreaUnit | null {
  if (unit === 'sqft') return 'sqft';
  if (unit === 'sqm' || unit === 'm2') return 'sqm';
  return null;
}

/** Wastage as a fraction of the area: `bps / 10000`. */
const plusWastage = (bps: number): Ratio => ({ num: 10_000n + BigInt(bps), den: 10_000n });

// ── Which calculator a product gets, and the facts each needs (SF4) ───────────────────────────

const COVERAGE_KEYS = ['coverage_per_box', 'coverage_per_roll'] as const;

/** The calculator for the product's category, or null when none applies. */
export function calculatorFor(
  product: Pick<Product, 'attributeDefs' | 'attributes'>,
): CalculatorKind | null {
  const keys = new Set(product.attributeDefs.map((d) => d.key));
  if (COVERAGE_KEYS.some((k) => keys.has(k))) return 'tiles';
  if (keys.has('coverage_per_litre')) return 'paint';
  if (product.attributes['type'] === 'tile_adhesive') return 'adhesive';
  if (product.attributes['type'] === 'grout') return 'grout';
  return null;
}

/** An area per container, in its unit. */
interface Coverage {
  per: Ratio;
  unit: AreaUnit;
}

export type Facts =
  | { kind: 'tiles'; coverage: Coverage; container: 'box' | 'roll'; piecesPerBox: number | null }
  | { kind: 'paint'; coverage: Coverage; packLitres: Ratio }
  | { kind: 'adhesive'; coverage: Coverage }
  | { kind: 'grout'; densityKgPerLitre: Ratio; packKg: Ratio };

export type FactsAnswer = { ok: true; facts: Facts } | { ok: false; missing: string[] };

const defOf = (product: Pick<Product, 'attributeDefs'>, key: string): ProductDef | undefined =>
  product.attributeDefs.find((d) => d.key === key);

/** An area-per-container fact: the value and the unit of its definition, or null. */
function coverageFact(
  product: Product,
  variant: Variant | undefined,
  key: string,
): Coverage | null {
  const def = defOf(product, key);
  const unit = areaUnitOf(def?.unit);
  const per = decimalRatio(factOf(product, variant, key));
  return def && unit && per ? { per, unit } : null;
}

/** The variant's declared net quantity in the unit asked (litres or kg), or null. */
function netQuantity(variant: Variant | undefined, unit: 'l' | 'kg'): Ratio | null {
  const amount = decimalRatio(variant?.netQuantity ?? null);
  if (!amount || !variant) return null;
  const small = unit === 'l' ? 'ml' : 'g';
  if (variant.netQuantityUnit === unit) return amount;
  if (variant.netQuantityUnit === small) return div(amount, whole(1000n));
  return null;
}

/** The facts the product gives its calculator, or the names of those it lacks (SF4). */
export function factsFor(
  kind: CalculatorKind,
  product: Product,
  variant: Variant | undefined,
  locale: Locale,
): FactsAnswer {
  const t = translator(locale, libShopCalculators);
  const missing = (...names: string[]): FactsAnswer => ({ ok: false, missing: names });
  switch (kind) {
    case 'tiles': {
      const key = COVERAGE_KEYS.find((k) => defOf(product, k)) ?? 'coverage_per_box';
      const coverage = coverageFact(product, variant, key);
      if (!coverage) return missing(defOf(product, key)?.label ?? t('missingCoveragePerBox'));
      const pieces = Number(factOf(product, variant, 'pieces_per_box'));
      return {
        ok: true,
        facts: {
          kind,
          coverage,
          container: key === 'coverage_per_roll' ? 'roll' : 'box',
          piecesPerBox: Number.isInteger(pieces) && pieces > 0 ? pieces : null,
        },
      };
    }
    case 'paint': {
      const coverage = coverageFact(product, variant, 'coverage_per_litre');
      const packDef = defOf(product, 'pack_size');
      const pack =
        (packDef?.unit === 'l' ? decimalRatio(factOf(product, variant, 'pack_size')) : null) ??
        netQuantity(variant, 'l');
      const names = [
        ...(coverage
          ? []
          : [defOf(product, 'coverage_per_litre')?.label ?? t('missingCoveragePerLitre')]),
        ...(pack ? [] : [t('missingPackLitres')]),
      ];
      return coverage && pack
        ? { ok: true, facts: { kind, coverage, packLitres: pack } }
        : missing(...names);
    }
    case 'adhesive': {
      const coverage = coverageFact(product, variant, 'coverage_per_bag');
      return coverage
        ? { ok: true, facts: { kind, coverage } }
        : missing(t('missingCoveragePerBag'));
    }
    case 'grout': {
      const density = decimalRatio(factOf(product, variant, 'density'));
      const pack = netQuantity(variant, 'kg');
      const names = [
        ...(density ? [] : [t('missingDensity')]),
        ...(pack ? [] : [t('missingPackKg')]),
      ];
      return density && pack
        ? { ok: true, facts: { kind, densityKgPerLitre: density, packKg: pack } }
        : missing(...names);
    }
  }
}

// ── The visitor's inputs ───────────────────────────────────────────────────────────────────────

export const DEFAULT_WASTAGE: Record<CalculatorKind, number> = {
  tiles: 10,
  paint: 0,
  adhesive: 5,
  grout: 10,
};
export const MAX_WASTAGE_PERCENT = 30;
export const DEFAULT_COATS = 2;
export const MAX_COATS = 4;
export const DEFAULT_JOINT_MM = 3;
/** Bigger than any floor a visitor prices online (a 10,000 m² site is a project, not a cart). */
const MAX_AREA_SQM: Ratio = whole(10_000n);

export interface CalculatorInputs {
  area?: string | undefined;
  unit?: string | undefined;
  wastage?: string | undefined;
  coats?: string | undefined;
  length?: string | undefined;
  width?: string | undefined;
  thickness?: string | undefined;
  joint?: string | undefined;
}

export type InputError = 'area' | 'wastage' | 'coats' | 'tile_size' | 'joint';

export interface Need {
  /** Area in its unit, and in m², exactly. */
  area: Ratio;
  unit: AreaUnit;
  wastageBps: number;
  coats: number;
  tile: { length: Ratio; width: Ratio; thickness: Ratio } | null;
  jointMm: Ratio;
}

/** A percentage from 0 to 30 with at most two decimals, as basis points; null otherwise. */
function wastageBps(value: string | undefined, kind: CalculatorKind): number | null {
  if (value === undefined || value.trim() === '') return DEFAULT_WASTAGE[kind] * 100;
  if (/^0+(\.0+)?$/.test(value.trim())) return 0;
  const r = decimalRatio(value);
  if (!r) return null;
  const bps = (r.num * 100n) / r.den;
  return (r.num * 100n) % r.den === 0n && bps <= BigInt(MAX_WASTAGE_PERCENT * 100)
    ? Number(bps)
    : null;
}

const lessThan = (a: Ratio, b: Ratio) => a.num * b.den < b.num * a.den;

/** The visitor's inputs as a need, or the first thing wrong with them. */
export function readNeed(
  kind: CalculatorKind,
  inputs: CalculatorInputs,
): { ok: true; need: Need } | { ok: false; error: InputError } {
  const unit: AreaUnit = inputs.unit === 'sqm' ? 'sqm' : 'sqft';
  const area = decimalRatio(inputs.area);
  if (!area || !lessThan(toSqm(area, unit), add(MAX_AREA_SQM, { num: 1n, den: 10_000n }))) {
    return { ok: false, error: 'area' };
  }
  const bps = wastageBps(inputs.wastage, kind);
  if (bps === null) return { ok: false, error: 'wastage' };
  const coats = inputs.coats ? Number(inputs.coats) : DEFAULT_COATS;
  if (kind === 'paint' && !(Number.isInteger(coats) && coats >= 1 && coats <= MAX_COATS)) {
    return { ok: false, error: 'coats' };
  }
  let tile: Need['tile'] = null;
  let joint: Ratio = whole(BigInt(DEFAULT_JOINT_MM));
  if (kind === 'grout') {
    const [length, width, thickness] = [inputs.length, inputs.width, inputs.thickness].map(
      decimalRatio,
    );
    if (!length || !width || !thickness) return { ok: false, error: 'tile_size' };
    tile = { length, width, thickness };
    if (inputs.joint) {
      const j = decimalRatio(inputs.joint);
      if (!j || lessThan(whole(15n), j)) return { ok: false, error: 'joint' };
      joint = j;
    }
  }
  return { ok: true, need: { area, unit, wastageBps: bps, coats, tile, jointMm: joint } };
}

// ── The answers ───────────────────────────────────────────────────────────────────────────────

export interface Answer {
  /** Boxes, rolls, packs or bags to buy: the smallest whole number that covers the need. */
  count: bigint;
  container: 'box' | 'roll' | 'pack' | 'bag';
  /** What the count is for, exactly: the area with wastage (m²), litres, or kg. */
  needed: Ratio;
  neededUnit: 'sqm' | 'l' | 'kg';
  /** What the count buys, in the same unit. */
  bought: Ratio;
  /** Tiles: pieces in those boxes, when the box says how many. */
  pieces: bigint | null;
}

/** The area with its wastage, in m². */
const areaWithWastage = (need: Need) =>
  mul(toSqm(need.area, need.unit), plusWastage(need.wastageBps));

/** SF4: how many containers the need takes, from the facts alone. */
export function answer(facts: Facts, need: Need): Answer {
  switch (facts.kind) {
    case 'tiles':
    case 'adhesive': {
      const needed = areaWithWastage(need);
      const per = toSqm(facts.coverage.per, facts.coverage.unit);
      const count = ceil(div(needed, per));
      return {
        count,
        container: facts.kind === 'adhesive' ? 'bag' : facts.container,
        needed,
        neededUnit: 'sqm',
        bought: mul(per, whole(count)),
        pieces:
          facts.kind === 'tiles' && facts.piecesPerBox ? count * BigInt(facts.piecesPerBox) : null,
      };
    }
    case 'paint': {
      // Litres = area × coats ÷ coverage per litre (per coat).
      const litres = div(
        mul(toSqm(need.area, need.unit), whole(BigInt(need.coats)), plusWastage(need.wastageBps)),
        toSqm(facts.coverage.per, facts.coverage.unit),
      );
      const count = ceil(div(litres, facts.packLitres));
      return {
        count,
        container: 'pack',
        needed: litres,
        neededUnit: 'l',
        bought: mul(facts.packLitres, whole(count)),
        pieces: null,
      };
    }
    case 'grout': {
      // kg = area (m²) × (L + W) ÷ (L × W) × T × J × density (L, W, T, J in mm), plus wastage.
      const { length, width, thickness } = need.tile!;
      const perSqm = mul(
        div(add(length, width), mul(length, width)),
        thickness,
        need.jointMm,
        facts.densityKgPerLitre,
      );
      const kg = mul(areaWithWastage(need), perSqm);
      const count = ceil(div(kg, facts.packKg));
      return {
        count,
        container: 'pack',
        needed: kg,
        neededUnit: 'kg',
        bought: mul(facts.packKg, whole(count)),
        pieces: null,
      };
    }
  }
}

/** A fraction for people: Indian grouping, at most two decimals, rounded up (never less). */
export function ratioText(r: Ratio, decimals = 2): string {
  const scale = 10n ** BigInt(decimals);
  const scaled = ceil({ num: r.num * scale, den: r.den });
  const value = Number(scaled) / Number(scale);
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: decimals }).format(value);
}

/** An area in m² back in the visitor's unit. */
export const inUnit = (sqm: Ratio, unit: AreaUnit): Ratio =>
  unit === 'sqft' ? div(sqm, SQFT_IN_SQM) : sqm;

/** "14 boxes". */
export const countText = (a: Pick<Answer, 'count' | 'container'>, locale: Locale) =>
  translator(locale, libShopCalculators)('count', {
    n: Number(a.count),
    count: a.count.toLocaleString('en-IN'),
    container: a.container,
  });

/** The answer's sentence: what the count covers, in the visitor's unit. */
export function answerSentence(a: Answer, need: Need, locale: Locale): string {
  const t = translator(locale, libShopCalculators);
  const common = {
    area: t('area', { area: ratioText(need.area), unit: need.unit }),
    wastage: need.wastageBps > 0 ? 'yes' : 'no',
    percent: need.wastageBps / 100,
    count: countText(a, locale),
  };
  switch (a.neededUnit) {
    case 'sqm':
      return t('answerArea', {
        ...common,
        covered: ratioText(inUnit(a.bought, need.unit)),
        unit: need.unit,
        withPieces: a.pieces ? 'yes' : 'no',
        pieces: a.pieces ? a.pieces.toLocaleString('en-IN') : '',
      });
    case 'l':
      return t('answerPaint', {
        ...common,
        coats: need.coats,
        needed: ratioText(a.needed),
        bought: ratioText(a.bought),
      });
    default:
      return t('answerGrout', {
        ...common,
        needed: ratioText(a.needed),
        bought: ratioText(a.bought),
      });
  }
}

/** Offers sold by a measure rather than a container: a count of boxes is not their quantity. */
const MEASURED_UNITS = new Set(['SQF', 'SQM', 'LTR', 'KGS', 'MTR']);

/** The quantity to price in the buy box for the answer, or null when the offer sells by measure. */
export function buyQuantity(a: Pick<Answer, 'count'>, offerUnit: string | null): number | null {
  if (!offerUnit || MEASURED_UNITS.has(offerUnit)) return null;
  return a.count <= 100_000n ? Number(a.count) : null;
}

/** The calculator's heading for its kind. */
export const calculatorTitle = (kind: CalculatorKind, locale: Locale): string =>
  translator(locale, libShopCalculators)(`title_${kind}`);

/** What is wrong with the visitor's numbers, in words. */
export const inputError = (error: InputError, locale: Locale): string =>
  translator(locale, libShopCalculators)(`error_${error}`, {
    max: error === 'coats' ? MAX_COATS : MAX_WASTAGE_PERCENT,
  });

/** The query parameters the calculator's form sends. */
export const INPUT_NAMES = [
  'area',
  'unit',
  'wastage',
  'coats',
  'length',
  'width',
  'thickness',
  'joint',
] as const;

/** The calculator's inputs from the page's query. */
export function inputsFrom(get: (name: string) => string | undefined): CalculatorInputs {
  return Object.fromEntries(INPUT_NAMES.map((name) => [name, get(name)])) as CalculatorInputs;
}

export type CalculatorState =
  | { kind: 'missing'; missing: string[] }
  | { kind: 'ask' }
  | { kind: 'error'; error: InputError }
  | { kind: 'answer'; answer: Answer; need: Need };

/** What the calculator shows for this product, variant and query (SF4). */
export function calculatorState(
  kind: CalculatorKind,
  product: Product,
  variant: Variant | undefined,
  inputs: CalculatorInputs,
  locale: Locale,
): CalculatorState {
  const facts = factsFor(kind, product, variant, locale);
  if (!facts.ok) return { kind: 'missing', missing: facts.missing };
  if (!inputs.area) return { kind: 'ask' };
  const need = readNeed(kind, inputs);
  if (!need.ok) return { kind: 'error', error: need.error };
  return { kind: 'answer', answer: answer(facts.facts, need.need), need: need.need };
}
