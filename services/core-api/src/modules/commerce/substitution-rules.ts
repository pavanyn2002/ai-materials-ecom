// Substitutions' pure rules (docs/design/grounded-assistance.md §3.1; plan TD-20): how a
// BOQ row's product and a substitute differ, worked out from their catalogue attributes and
// their winning offers; which differences a buyer must acknowledge; and the facts a note is
// written from. Nothing here judges whether a substitute is suitable: a difference is stated,
// a missing value is said to be missing, and the buyer decides.
import type { BoqVariant } from './boq-rules';
import { factValue, keyed, type Fact } from './grounded-rules';

export const DIFFERENCE_KINDS = [
  'attribute',
  'brand',
  /** What one box, roll or pack holds: it changes how many the row needs. */
  'pack',
  'unit',
  'price',
  'delivery',
  /** The row's current product has an approved specification (TD-10, R9). */
  'spec_approval',
] as const;
export type DifferenceKind = (typeof DIFFERENCE_KINDS)[number];

/** Q1: price and delivery are shown, not required. */
export const DEFAULT_MATERIAL: readonly DifferenceKind[] = [
  'attribute',
  'brand',
  'pack',
  'unit',
  'spec_approval',
];

export const SPEC_APPROVED_POLICIES = ['warn', 'block'] as const;
export type SpecApprovedPolicy = (typeof SPEC_APPROVED_POLICIES)[number];

/** The attributes that say what a box, roll or pack holds (Catalogue's `boqCandidates`). */
const PACK_KEYS = new Set(['coverage_per_box', 'coverage_per_roll', 'pack_size']);

export interface Difference {
  /** Stable for one difference: `brand`, `price`, `attribute:finish`. What a buyer acknowledges. */
  key: string;
  kind: DifferenceKind;
  /** `brand`, `finish`, `coverage per box`: the attribute's key in words. */
  label: string;
  /** Each side's value as the record writes it; null when that side does not state it. */
  from: string | null;
  to: string | null;
  /** Whether the buyer must acknowledge it before substituting (`commerce.substitutions.material`). */
  material: boolean;
}

/** A side's winning offer as the buy box judged it at the place and quantity. */
export interface OfferSide {
  offerId: string;
  /** Per unit, before GST. */
  pricePaise: bigint;
  unit: string;
  deliveryDays: number;
}

/** `₹1234.50`, `₹80`: paise as a figure a note may copy. */
export function rupeesOf(paise: bigint): string {
  const whole = paise / 100n;
  const fraction = paise % 100n;
  return fraction === 0n ? `₹${whole}` : `₹${whole}.${fraction.toString().padStart(2, '0')}`;
}

const words = (key: string) => key.replace(/_/g, ' ');

/** An attribute's value as written, with its unit; null when absent or empty. */
function valueOf(variant: BoqVariant, key: string): string | null {
  const raw = variant.attributes[key];
  if (raw === undefined || raw === null || raw === '') return null;
  const text = Array.isArray(raw)
    ? raw.map(String).join(', ')
    : typeof raw === 'boolean'
      ? raw
        ? 'yes'
        : 'no'
      : typeof raw === 'object'
        ? JSON.stringify(raw)
        : String(raw);
  if (text.trim() === '') return null;
  const unit = variant.attributeUnits[key];
  return factValue(unit ? `${text} ${unit}` : text);
}

const same = (a: string | null, b: string | null) =>
  (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/**
 * Every difference between the row's product and a substitute, in a fixed order: brand, the
 * attributes by key (one side not stating a value is a difference), unit, price, delivery, then
 * the approved specification. `fromOffer` is null when the row's product has no offer there now.
 */
export function differencesOf(
  from: BoqVariant,
  to: BoqVariant,
  fromOffer: OfferSide | null,
  toOffer: OfferSide,
  policy: { material: readonly DifferenceKind[]; specApproved: boolean },
): Difference[] {
  const material = new Set(policy.material);
  const out: Difference[] = [];
  const add = (
    key: string,
    kind: DifferenceKind,
    label: string,
    a: string | null,
    b: string | null,
  ) => out.push({ key, kind, label, from: a, to: b, material: material.has(kind) });

  if (!same(from.brand, to.brand)) add('brand', 'brand', 'brand', from.brand, to.brand);
  const keys = [
    ...new Set([...Object.keys(from.attributes), ...Object.keys(to.attributes)]),
  ].sort();
  for (const key of keys) {
    const a = valueOf(from, key);
    const b = valueOf(to, key);
    if (a === null && b === null) continue;
    if (same(a, b)) continue;
    add(`attribute:${key}`, PACK_KEYS.has(key) ? 'pack' : 'attribute', words(key), a, b);
  }
  if (fromOffer && fromOffer.unit !== toOffer.unit) {
    add('unit', 'unit', 'selling unit', fromOffer.unit, toOffer.unit);
  }
  const fromPrice = fromOffer ? rupeesOf(fromOffer.pricePaise) : null;
  const toPrice = rupeesOf(toOffer.pricePaise);
  if (fromPrice !== toPrice) add('price', 'price', 'price before GST', fromPrice, toPrice);
  const fromDays = fromOffer ? `${fromOffer.deliveryDays} days` : null;
  const toDays = `${toOffer.deliveryDays} days`;
  if (fromDays !== toDays) add('delivery', 'delivery', 'delivery', fromDays, toDays);
  if (policy.specApproved) {
    add('spec_approval', 'spec_approval', 'approved specification', 'approved', null);
  }
  return out;
}

/** The material differences not among `acknowledged`: none, and the substitution may be approved. */
export const unacknowledged = (
  differences: readonly Difference[],
  acknowledged: readonly string[],
): Difference[] => {
  const seen = new Set(acknowledged);
  return differences.filter((d) => d.material && !seen.has(d.key));
};

/** "Substitute A", "Substitute B", …: how the note names a substitute (never its seller). */
export const substituteLetter = (index: number) =>
  `Substitute ${index < 26 ? String.fromCharCode(65 + index) : String(index + 1)}`;

export interface SubstituteForFacts {
  variant: BoqVariant;
  offer: OfferSide;
  differences: readonly Difference[];
}

const stated = (value: string | null) => (value === null ? 'not stated' : `"${value}"`);

/**
 * The facts a substitution note is written from (A1): the row's product, then each substitute
 * and each of its differences. Titles and brands are the catalogue's words, quoted as data.
 */
export function substitutionFacts(
  current: { variant: BoqVariant; offer: OfferSide | null; specApprovalId: string | null },
  substitutes: readonly SubstituteForFacts[],
  context: { quantity: number; city: string; at: Date; rowNo: number },
): Fact[] {
  const facts: Omit<Fact, 'key'>[] = [];
  const product = (v: BoqVariant) =>
    `${stated(factValue(v.title))} by ${stated(factValue(v.brand, 40))}`;
  const offered = (o: OfferSide) =>
    `${rupeesOf(o.pricePaise)} per ${o.unit} before GST, delivery in ${o.deliveryDays} days`;
  facts.push({
    text: `The row's product is ${product(current.variant)}; ${
      current.offer
        ? `offered now at ${offered(current.offer)}`
        : 'not offered at this place and quantity now'
    }.`,
    source: {
      kind: current.offer ? 'offer' : 'variant',
      id: current.offer?.offerId ?? current.variant.variantId,
      label: current.variant.title,
      at: context.at,
    },
  });
  if (current.specApprovalId) {
    facts.push({
      text: "The row's product has a specification approved by the business; a substitute is not covered by that approval.",
      source: {
        kind: 'spec_approval',
        id: current.specApprovalId,
        label: current.variant.title,
        at: null,
      },
    });
  }
  substitutes.forEach((s, i) => {
    const letter = substituteLetter(i);
    facts.push({
      text: `${letter} is ${product(s.variant)}; offered now at ${offered(s.offer)}.`,
      source: { kind: 'offer', id: s.offer.offerId, label: s.variant.title, at: context.at },
    });
    for (const d of s.differences) {
      if (d.kind === 'spec_approval') continue;
      facts.push({
        text: `${letter} differs in "${factValue(d.label, 60)}": the row's product ${stated(d.from)}, ${letter} ${stated(d.to)}.`,
        source: { kind: 'variant', id: s.variant.variantId, label: s.variant.title, at: null },
      });
    }
    if (s.differences.every((d) => d.kind === 'price' || d.kind === 'delivery')) {
      facts.push({
        text: `${letter} states the same brand and catalogue attributes as the row's product.`,
        source: { kind: 'variant', id: s.variant.variantId, label: s.variant.title, at: null },
      });
    }
  });
  facts.push({
    text: `Prices and delivery are for ${context.quantity} units delivered to ${factValue(context.city, 40)}, as offered now; they can change before an order is placed.`,
    source: { kind: 'assumption', id: null, label: 'Place and quantity', at: context.at },
  });
  return keyed(facts);
}
