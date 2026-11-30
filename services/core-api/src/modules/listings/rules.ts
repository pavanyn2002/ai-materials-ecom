// The listings module's rules (docs/design/listing-extraction.md): a suggested value held to the
// category's schema with the seller's jargon (E2), the price check (L2) and the photo checks.
// Pure, so they are tested without a database.
import { findPersonalData } from '@platform/ai';
import {
  MAX_TEXT_VALUE,
  valueProblem,
  type AttributeDef,
  type AttributeValue,
  type Attributes,
} from '../catalogue';
import type { FlagCheck } from './schema';

/** A term as it is matched: lower case, accents dropped, only letters, digits and dots. */
export const normaliseTerm = (text: string): string =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '');

export interface JargonEntry {
  categoryId: string | null;
  attributeKey: string;
  term: string;
  termKey: string;
  value: string;
}

/** A seller's word to its standard value for an attribute, or undefined. */
export type JargonLookup = (attributeKey: string, text: string) => string | undefined;

/**
 * The dictionary as it applies in a category: its own and its ancestors' entries (nearest first)
 * before the global ones. `path` is the category and its ancestors, nearest first.
 */
export function jargonFor(entries: readonly JargonEntry[], path: readonly string[]): JargonLookup {
  const rank = (e: JargonEntry) =>
    e.categoryId === null ? path.length : path.indexOf(e.categoryId);
  const usable = entries
    .filter((e) => e.categoryId === null || path.includes(e.categoryId))
    .sort((a, b) => rank(a) - rank(b));
  return (attributeKey, text) => {
    const key = normaliseTerm(text);
    if (!key) return undefined;
    return usable.find((e) => e.attributeKey === attributeKey && e.termKey === key)?.value;
  };
}

/** The entries a prompt is shown for these attributes (§6): at most `limit`, nearest first. */
export function jargonShown(
  entries: readonly JargonEntry[],
  path: readonly string[],
  keys: readonly string[],
  limit = 200,
): { attributeKey: string; term: string; value: string }[] {
  const rank = (e: JargonEntry) =>
    e.categoryId === null ? path.length : path.indexOf(e.categoryId);
  return entries
    .filter((e) => keys.includes(e.attributeKey))
    .filter((e) => e.categoryId === null || path.includes(e.categoryId))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, limit)
    .map((e) => ({ attributeKey: e.attributeKey, term: e.term, value: e.value }));
}

export type MapVia = 'option' | 'jargon' | 'unit' | 'as_is';
export const REFUSAL_REASONS = [
  'unknown_attribute',
  'not_an_option',
  'not_a_number',
  'unit_mismatch',
  'not_yes_no',
  'personal_data',
  'too_long',
  'repeated',
  /** TD-20 (grounded-assistance.md §3.3): a value given without the words it was read from. */
  'no_evidence',
] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export type Mapped =
  | { ok: true; value: AttributeValue; via: MapVia; term?: string }
  | { ok: false; reason: RefusalReason; message: string };

const refuse = (reason: RefusalReason, message: string): Mapped => ({ ok: false, reason, message });

/** The option a word names, by its normalised form or through the dictionary. */
function optionFor(
  def: AttributeDef,
  text: string,
  jargon: JargonLookup,
): { option: string; via: MapVia; term?: string } | undefined {
  const options = def.options ?? [];
  const byForm = (word: string) => options.find((o) => normaliseTerm(o) === normaliseTerm(word));
  const direct = byForm(text);
  if (direct) return { option: direct, via: 'option' };
  const standard = jargon(def.key, text);
  const known = standard === undefined ? undefined : byForm(standard);
  return known ? { option: known, via: 'jargon', term: text.trim() } : undefined;
}

/** Units a number may be written in, by dimension, in the dimension's base unit. */
const UNITS: Record<string, { dimension: string; factor: number }> = {
  mm: { dimension: 'length', factor: 1 },
  cm: { dimension: 'length', factor: 10 },
  m: { dimension: 'length', factor: 1000 },
  in: { dimension: 'length', factor: 25.4 },
  ft: { dimension: 'length', factor: 304.8 },
  g: { dimension: 'mass', factor: 1 },
  kg: { dimension: 'mass', factor: 1000 },
  ml: { dimension: 'volume', factor: 1 },
  l: { dimension: 'volume', factor: 1000 },
  sqft: { dimension: 'area', factor: 1 },
  sqm: { dimension: 'area', factor: 10.7639 },
  pcs: { dimension: 'count', factor: 1 },
};

/** How people write units, to the table's names. */
const UNIT_WORDS: [RegExp, string][] = [
  [/^(sq\.?\s*ft\.?|sqft|ft2|ft²|square\s*feet|sq\.?\s*feet)$/, 'sqft'],
  [/^(sq\.?\s*m\.?|sqm|m2|m²|square\s*met(re|er)s?)$/, 'sqm'],
  [/^(mm|millimet(re|er)s?)$/, 'mm'],
  [/^(cm|centimet(re|er)s?)$/, 'cm'],
  [/^(m|met(re|er)s?|mtrs?)$/, 'm'],
  [/^(in|inch|inches|")$/, 'in'],
  [/^(ft|feet|foot|')$/, 'ft'],
  [/^(g|gm|gms|grams?)$/, 'g'],
  [/^(kg|kgs|kilograms?)$/, 'kg'],
  [/^(ml|millilit(re|er)s?)$/, 'ml'],
  [/^(l|ltr|ltrs|lit(re|er)s?)$/, 'l'],
  [/^(pcs|pc|nos|no\.?|pieces?)$/, 'pcs'],
];

const unitOf = (word: string): string | null | undefined => {
  const w = word.trim().toLowerCase();
  if (!w) return null;
  return UNIT_WORDS.find(([pattern]) => pattern.test(w))?.[1];
};

/** A number with an optional unit: `8 mm`, `0.8cm`, `1,200 sq ft`. Undefined when it is not one. */
function readNumber(text: string): { amount: number; unit: string | null | undefined } | undefined {
  const match = /^\s*(\d{1,3}(?:,\d{2,3})+|\d+)?(\.\d+)?\s*(.*?)\s*$/.exec(text);
  if (!match || (!match[1] && !match[2])) return undefined;
  const amount = Number(`${(match[1] ?? '0').replace(/,/g, '')}${match[2] ?? ''}`);
  if (!Number.isFinite(amount)) return undefined;
  return { amount, unit: unitOf(match[3] ?? '') };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function mapNumber(def: AttributeDef, candidates: readonly string[]): Mapped {
  let mismatch: Mapped | undefined;
  for (const text of candidates) {
    const read = readNumber(text);
    if (!read) continue;
    if (read.unit === undefined) {
      mismatch = refuse('unit_mismatch', `“${text.trim()}” is not in a unit we know.`);
      continue;
    }
    // null: the attribute has no unit; undefined: one this table cannot convert.
    const wanted = def.unit ? unitOf(def.unit) : null;
    if (read.unit === null || wanted === null || read.unit === wanted) {
      return { ok: true, value: round3(read.amount), via: 'as_is' };
    }
    const from = UNITS[read.unit];
    const to = wanted ? UNITS[wanted] : undefined;
    if (from && to && from.dimension === to.dimension) {
      return { ok: true, value: round3((read.amount * from.factor) / to.factor), via: 'unit' };
    }
    mismatch = refuse('unit_mismatch', `“${text.trim()}” is not in ${def.unit}.`);
  }
  return mismatch ?? refuse('not_a_number', `${def.label} needs a number.`);
}

const YES = new Set(['yes', 'y', 'true', '1', 'available']);
const NO = new Set(['no', 'n', 'false', '0', 'notavailable', 'none']);

function mapBoolean(
  def: AttributeDef,
  candidates: readonly string[],
  jargon: JargonLookup,
): Mapped {
  for (const text of candidates) {
    const key = normaliseTerm(text);
    if (YES.has(key)) return { ok: true, value: true, via: 'as_is' };
    if (NO.has(key)) return { ok: true, value: false, via: 'as_is' };
    const standard = normaliseTerm(jargon(def.key, text) ?? '');
    if (YES.has(standard)) return { ok: true, value: true, via: 'jargon', term: text.trim() };
    if (NO.has(standard)) return { ok: true, value: false, via: 'jargon', term: text.trim() };
  }
  return refuse('not_yes_no', `${def.label} is yes or no.`);
}

function mapText(def: AttributeDef, candidates: readonly string[], jargon: JargonLookup): Mapped {
  const text = candidates.map((c) => c.trim()).find(Boolean) ?? '';
  const standard = jargon(def.key, text);
  const value = (standard ?? text).trim();
  if (value.length > MAX_TEXT_VALUE) {
    return refuse('too_long', `${def.label} is at most ${MAX_TEXT_VALUE} characters.`);
  }
  if (findPersonalData(value).length > 0) {
    return refuse('personal_data', `${def.label} looked like contact details; it is left out.`);
  }
  return standard === undefined
    ? { ok: true, value, via: 'as_is' }
    : { ok: true, value, via: 'jargon', term: text };
}

/**
 * E2: one attribute's suggested words held to its definition. `values` are the model's standard
 * values, `raw` the words in the source; both are tried, in that order. The result always passes
 * catalogue's `valueProblem`, or is a refusal with its reason.
 */
export function mapAttribute(
  def: AttributeDef,
  values: readonly string[],
  raw: string,
  jargon: JargonLookup,
): Mapped {
  const candidates = [...values, raw].filter((c) => c.trim().length > 0);
  let mapped: Mapped;
  switch (def.type) {
    case 'enum': {
      const found = candidates.map((c) => optionFor(def, c, jargon)).find(Boolean);
      mapped = found
        ? {
            ok: true,
            value: found.option,
            via: found.via,
            ...(found.term ? { term: found.term } : {}),
          }
        : refuse('not_an_option', `${def.label} is one of: ${(def.options ?? []).join(', ')}.`);
      break;
    }
    case 'multi_enum': {
      const parts = (values.length > 0 ? values : [raw])
        .flatMap((text) => text.split(/\s*(?:,|\/|;|&|\band\b)\s*/))
        .map((p) => p.trim())
        .filter(Boolean);
      const found = parts.map((p) => optionFor(def, p, jargon));
      const options = [...new Set(found.flatMap((f) => (f ? [f.option] : [])))];
      mapped =
        options.length > 0 && found.every(Boolean)
          ? {
              ok: true,
              value: options,
              via: found.some((f) => f?.via === 'jargon') ? 'jargon' : 'option',
            }
          : refuse('not_an_option', `${def.label} is among: ${(def.options ?? []).join(', ')}.`);
      break;
    }
    case 'number':
      mapped = mapNumber(def, candidates);
      break;
    case 'boolean':
      mapped = mapBoolean(def, candidates, jargon);
      break;
    case 'text':
      mapped = mapText(def, candidates, jargon);
      break;
  }
  // Belt and braces: nothing leaves here that the catalogue would refuse (E2, E5).
  if (mapped.ok && valueProblem(def, mapped.value) !== null) {
    return refuse('not_an_option', valueProblem(def, mapped.value) ?? '');
  }
  return mapped;
}

/** What the model answered (the prompt's output, G3). */
export interface ExtractedDraft {
  title: string | null;
  brand: string | null;
  model: string | null;
  attributes: { key: string; values: string[]; raw: string }[];
}

export interface SuggestedAttribute {
  key: string;
  label: string;
  level: 'product' | 'variant';
  value: AttributeValue;
  raw: string;
  via: MapVia;
  /** The seller's word the dictionary translated. */
  term: string | null;
}

export interface RefusedValue {
  key: string;
  label: string | null;
  raw: string;
  reason: RefusalReason;
  message: string;
}

export interface Suggestion {
  categoryId: string;
  title: string | null;
  brand: string | null;
  model: string | null;
  attributes: SuggestedAttribute[];
  refused: RefusedValue[];
  /** Required attributes the source did not give. */
  missing: { key: string; label: string }[];
}

const NAMES = { title: 'Name', brand: 'Brand', model: 'Model' } as const;

/** An attribute key the category lacks, said as words: `warranty_years` → "Warranty years". */
const keyWords = (key: string): string => {
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : key;
};
const NAME_LIMITS = { title: 200, brand: 120, model: 200 } as const;

/** E2 for the whole answer: every value held to the schema, refusals and gaps listed. */
export function mapSuggestion(
  draft: ExtractedDraft,
  defs: readonly AttributeDef[],
  jargon: JargonLookup,
  categoryId: string,
  /** §3.3: a value without its evidence is left blank (`listings.extraction.require_evidence`). */
  options: { requireEvidence: boolean } = { requireEvidence: true },
): Suggestion {
  const refused: RefusedValue[] = [];
  const names = Object.fromEntries(
    (Object.keys(NAMES) as (keyof typeof NAMES)[]).map((field) => {
      const text = draft[field]?.trim() ?? '';
      if (!text) return [field, null];
      if (text.length > NAME_LIMITS[field] || findPersonalData(text).length > 0) {
        const personal = findPersonalData(text).length > 0;
        refused.push({
          key: field,
          label: NAMES[field],
          // Contact details are not shown back, not even as the reason's evidence.
          raw: personal ? '' : text.slice(0, 200),
          reason: personal ? 'personal_data' : 'too_long',
          message: `${NAMES[field]} is left out: check it yourself.`,
        });
        return [field, null];
      }
      return [field, text];
    }),
  ) as Record<keyof typeof NAMES, string | null>;
  const attributes: SuggestedAttribute[] = [];
  const seen = new Set<string>();
  for (const item of draft.attributes) {
    const def = defs.find((d) => d.key === item.key);
    const raw = item.raw.trim() || item.values.join(', ');
    if (!def) {
      const words = keyWords(item.key);
      refused.push({
        key: item.key,
        label: words,
        raw,
        reason: 'unknown_attribute',
        message: `This category has no “${words.toLowerCase()}”; it is left out.`,
      });
      continue;
    }
    if (seen.has(def.key)) {
      refused.push({
        key: def.key,
        label: def.label,
        raw,
        reason: 'repeated',
        message: `${def.label} was given twice; the first is kept.`,
      });
      continue;
    }
    if (options.requireEvidence && item.raw.trim() === '') {
      // The guess is shown so the seller knows what was dropped, never as a value to keep.
      const guess = item.values.join(', ').slice(0, 200);
      refused.push({
        key: def.key,
        label: def.label,
        raw: findPersonalData(guess).length > 0 ? '' : guess,
        reason: 'no_evidence',
        message: `${def.label} is left blank: the AI did not show where your material says it.`,
      });
      continue;
    }
    const mapped = mapAttribute(def, item.values, item.raw, jargon);
    if (!mapped.ok) {
      refused.push({
        key: def.key,
        label: def.label,
        raw: mapped.reason === 'personal_data' ? '' : raw,
        reason: mapped.reason,
        message: mapped.message,
      });
      continue;
    }
    seen.add(def.key);
    attributes.push({
      key: def.key,
      label: def.label,
      level: def.level,
      value: mapped.value,
      raw,
      via: mapped.via,
      term: mapped.term ?? null,
    });
  }
  const missing = defs
    .filter((d) => d.required && !seen.has(d.key))
    .map((d) => ({ key: d.key, label: d.label }));
  return { categoryId, ...names, attributes, refused, missing };
}

// ---------------------------------------------------------------------------------------------
// The price check (L2)

export interface PriceThresholds {
  /** Flag at or above `ratio` × the median, or at or below the median ÷ `ratio`. */
  ratio: number;
  /** The fewest other sellers with a comparable offer for a median to count. */
  minSellers: number;
}

export interface PricedOffer {
  sellerOrgId: string;
  pricePaise: bigint;
  attributes: Attributes;
}

/** The comparison axes (§6, Q4): the attributes that are both required and facets. */
export const comparableKeys = (defs: readonly AttributeDef[]): string[] =>
  defs.filter((d) => d.required && d.facet).map((d) => d.key);

const comparable = (value: AttributeValue | undefined): string =>
  value === undefined
    ? ''
    : Array.isArray(value)
      ? value.map(normaliseTerm).sort().join('|')
      : normaliseTerm(String(value));

/**
 * The comparison axes' values as the database can match them (§6): each scalar value in the
 * normalised form, lower case and only letters, digits and dots. Several-valued ones are left to
 * `sameOn` after the read.
 */
export function comparableMatch(
  keys: readonly string[],
  values: Attributes,
): Record<string, string> {
  const match: Record<string, string> = {};
  for (const key of keys) {
    const value = values[key];
    if (Array.isArray(value)) continue;
    match[key] = value === undefined ? '' : normaliseTerm(String(value));
  }
  return match;
}

/** Whether two offers' variants match on every comparison axis. */
export const sameOn = (keys: readonly string[], a: Attributes, b: Attributes): boolean =>
  keys.every((key) => comparable(a[key]) === comparable(b[key]));

/** The median of integer paise; the lower middle for an even count (no fractions of a paisa). */
export function medianPaise(prices: readonly bigint[]): bigint {
  if (prices.length === 0) throw new Error('no prices');
  const sorted = [...prices].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor((sorted.length - 1) / 2)]!;
}

export interface PriceFinding {
  check: Extract<FlagCheck, 'price_far_above' | 'price_far_below'>;
  medianPaise: bigint;
  sellers: number;
}

/**
 * L2: an offer's price against the median of the other sellers' comparable offers, each seller
 * counted once at its lowest. Null when the sample is too small or the price is within the band.
 */
export function priceFinding(
  offer: PricedOffer,
  others: readonly PricedOffer[],
  keys: readonly string[],
  thresholds: PriceThresholds,
): PriceFinding | null {
  const lowest = new Map<string, bigint>();
  for (const other of others) {
    if (other.sellerOrgId === offer.sellerOrgId) continue;
    if (!sameOn(keys, offer.attributes, other.attributes)) continue;
    const seen = lowest.get(other.sellerOrgId);
    if (seen === undefined || other.pricePaise < seen)
      lowest.set(other.sellerOrgId, other.pricePaise);
  }
  if (lowest.size < Math.max(1, thresholds.minSellers)) return null;
  const median = medianPaise([...lowest.values()]);
  const ratio = BigInt(thresholds.ratio);
  if (offer.pricePaise >= ratio * median) {
    return { check: 'price_far_above', medianPaise: median, sellers: lowest.size };
  }
  if (offer.pricePaise * ratio <= median) {
    return { check: 'price_far_below', medianPaise: median, sellers: lowest.size };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The photo checks (§6)

export interface PhotoThresholds {
  minShortSide: number;
  minSharpness: number;
}

/** A long side more than this many times the short one is not a product photo. */
export const MAX_ASPECT = 3;

export interface PhotoMeasure {
  width: number;
  height: number;
  sharpness: number;
}

/** What the photo checks find in one measured photo. */
export function photoFindings(
  photo: PhotoMeasure,
  thresholds: PhotoThresholds,
): Extract<FlagCheck, `photo_${string}`>[] {
  const short = Math.min(photo.width, photo.height);
  const long = Math.max(photo.width, photo.height);
  const found: Extract<FlagCheck, `photo_${string}`>[] = [];
  if (short < thresholds.minShortSide) found.push('photo_low_resolution');
  if (short === 0 || long / short > MAX_ASPECT) found.push('photo_odd_shape');
  if (photo.sharpness < thresholds.minSharpness) found.push('photo_blurry');
  return found;
}
