// The listing quality score (docs/design/seller-hub.md §4.3, S6, Q8): per offer, 100 less the sum
// of its deductions, never below 0, each with its reason, its fix and who makes it. The offer's
// half comes from Commerce, the product's from the catalogue's facts. Advice, not a gate: the
// rules that stop a sale stay in Commerce and Network. Pure: unit-tested.
import { count, rupees } from './format';
import type { ListingFactsView, OfferView } from './types';

export type FixWho = 'you' | 'catalogue';
export type Band = 'good' | 'fair' | 'poor' | 'off';

export interface Deduction {
  code: string;
  points: number;
  /** What is wrong, in a sentence. */
  message: string;
  /** What to do about it. */
  fix: string;
  who: FixWho;
}

export interface Quality {
  /** Null when the offer is withdrawn: off sale is not scored. */
  score: number | null;
  band: Band;
  deductions: Deduction[];
}

export type QualityOffer = Pick<
  OfferView,
  'status' | 'mrpPaise' | 'stock' | 'lowStockThreshold' | 'lowStock' | 'leadDays' | 'problems'
>;
export type QualityFacts = Pick<
  ListingFactsView,
  | 'categoryApproved'
  | 'categoryName'
  | 'sellable'
  | 'productStatus'
  | 'variantStatus'
  | 'images'
  | 'gtin'
  | 'mrpPaise'
  | 'gstRateBps'
  | 'problems'
>;

/** Dispatching later than this ranks lower in the buy box (offers.md O5). */
export const FAST_DISPATCH_DAYS = 3;
/** Photos a good listing shows (catalogue.md's own score asks for three). */
export const GOOD_PHOTOS = 3;

const ATTRIBUTE_CODES = new Set(['attribute_missing', 'attribute_invalid']);
const DECLARATION_CODES = new Set(['declaration_missing', 'bis_missing', 'bis_expired']);

export const bandOf = (score: number | null): Band =>
  score === null ? 'off' : score >= 80 ? 'good' : score >= 50 ? 'fair' : 'poor';

/** The offer's half: what the seller fixes on the offer itself. */
function offerDeductions(offer: QualityOffer, facts: QualityFacts | undefined): Deduction[] {
  const out: Deduction[] = [];
  const add = (code: string, points: number, message: string, fix: string) =>
    out.push({ code, points, message, fix, who: 'you' });
  const { stock } = offer;
  const available = stock.available ?? 0;
  if (stock.tracked && available <= 0) {
    add('out_of_stock', 15, 'Out of stock: shoppers cannot buy it.', 'Restock, or withdraw it.');
  }
  if (!stock.tracked) {
    add(
      'stock_untracked',
      15,
      'Stock is not tracked, so you can be sold out by surprise.',
      'Enter the units on hand.',
    );
  }
  const catalogueMrp = facts?.mrpPaise ?? null;
  // Commerce weighs the price with GST against the catalogue's MRP (R2-73).
  if (offer.problems.includes('above_mrp')) {
    add(
      'above_mrp',
      25,
      catalogueMrp === null
        ? 'Your price with GST is above the product’s MRP.'
        : `Your price with GST is above the product’s MRP of ${rupees(catalogueMrp)}.`,
      'Lower the price, or declare the MRP printed on your stock.',
    );
  }
  if (offer.mrpPaise === null && catalogueMrp === null) {
    add('no_mrp', 10, 'No MRP is declared.', 'Enter the MRP printed on your stock.');
  }
  if (stock.tracked && available > 0 && offer.lowStock) {
    add('low_stock', 5, `Running low: ${count(available)} left.`, 'Restock soon.');
  }
  if (stock.tracked && offer.lowStockThreshold === null) {
    add(
      'no_low_stock_level',
      5,
      'No low-stock level is set.',
      'Set one, to hear before you run out.',
    );
  }
  if (offer.leadDays > FAST_DISPATCH_DAYS) {
    add(
      'slow_dispatch',
      5,
      `Dispatched in ${offer.leadDays} days.`,
      `Dispatch within ${FAST_DISPATCH_DAYS} days: delivery time ranks the buy box.`,
    );
  }
  return out;
}

/** The product's half: what the catalogue team fixes, with what the seller can send them. */
function productDeductions(facts: QualityFacts): Deduction[] {
  const out: Deduction[] = [];
  const add = (code: string, points: number, message: string, fix: string, who: FixWho) =>
    out.push({ code, points, message, fix, who });
  if (facts.images.ready === 0) {
    add(
      'no_images',
      20,
      'The product has no photos.',
      'Send photos to the catalogue team.',
      'catalogue',
    );
  } else if (facts.images.ready < GOOD_PHOTOS) {
    add(
      'few_images',
      5,
      `The product has ${facts.images.ready} of ${GOOD_PHOTOS} photos.`,
      'Send more photos to the catalogue team.',
      'catalogue',
    );
  }
  const attributes = facts.problems.filter((p) => ATTRIBUTE_CODES.has(p.code));
  if (attributes.length > 0) {
    add(
      'attributes_missing',
      15,
      `Details missing: ${attributes.map((p) => p.message.replace(/\.$/, '')).join('; ')}.`,
      'Send the missing details to the catalogue team.',
      'catalogue',
    );
  }
  if (facts.problems.some((p) => DECLARATION_CODES.has(p.code))) {
    add(
      'declarations_missing',
      15,
      'Legal declarations (or the BIS licence) are missing.',
      'The catalogue team adds them; the product cannot be published until then.',
      'catalogue',
    );
  }
  if (!facts.gtin) {
    add(
      'no_barcode',
      5,
      'The product has no barcode (GTIN).',
      'Send the GTIN to the catalogue team.',
      'catalogue',
    );
  }
  return out;
}

/** S6: an offer's score, its band and every deduction, most points first. */
export function listingQuality(offer: QualityOffer, facts: QualityFacts | undefined): Quality {
  if (offer.status === 'withdrawn') return { score: null, band: 'off', deductions: [] };
  const deductions: Deduction[] = [];
  if (facts && !facts.categoryApproved) {
    deductions.push({
      code: 'category_not_approved',
      points: 40,
      message: `You are not approved to sell in ${facts.categoryName || 'this category'}.`,
      fix: `Ask to sell in ${facts.categoryName || 'it'} under Categories.`,
      who: 'you',
    });
  }
  if (facts && !facts.sellable) {
    deductions.push({
      code: 'not_on_sale',
      points: 20,
      message:
        facts.variantStatus === 'discontinued' || facts.productStatus === 'archived'
          ? 'The product is discontinued in the catalogue.'
          : 'The product is not published in the catalogue yet.',
      fix: 'The catalogue team publishes it; nothing sells until then.',
      who: 'catalogue',
    });
  }
  deductions.push(...offerDeductions(offer, facts));
  if (facts) deductions.push(...productDeductions(facts));
  const sorted = deductions
    .map((d, i) => ({ d, i }))
    .sort((a, b) => b.d.points - a.d.points || a.i - b.i)
    .map(({ d }) => d);
  const score = Math.max(0, 100 - sorted.reduce((sum, d) => sum + d.points, 0));
  return { score, band: bandOf(score), deductions: sorted };
}

export interface QualitySummary {
  scored: number;
  /** The mean score of scored offers, rounded; null when none is scored. */
  average: number | null;
  bands: Record<Band, number>;
  /** The fixes that would lift the most offers: code, fix and how many offers it concerns. */
  topFixes: { code: string; fix: string; who: FixWho; offers: number }[];
}

/** The overview's meter: how the offers spread, and what to fix first. */
export function qualitySummary(qualities: readonly Quality[]): QualitySummary {
  const bands: Record<Band, number> = { good: 0, fair: 0, poor: 0, off: 0 };
  const fixes = new Map<
    string,
    { code: string; fix: string; who: FixWho; offers: number; points: number }
  >();
  let total = 0;
  let scored = 0;
  for (const q of qualities) {
    bands[q.band] += 1;
    if (q.score === null) continue;
    scored += 1;
    total += q.score;
    for (const d of q.deductions) {
      const seen = fixes.get(d.code);
      fixes.set(d.code, {
        code: d.code,
        fix: d.fix,
        who: d.who,
        offers: (seen?.offers ?? 0) + 1,
        points: (seen?.points ?? 0) + d.points,
      });
    }
  }
  const topFixes = [...fixes.values()]
    .sort((a, b) => b.points - a.points || a.code.localeCompare(b.code))
    .slice(0, 3)
    .map(({ code, fix, who, offers }) => ({ code, fix, who, offers }));
  return { scored, average: scored === 0 ? null : Math.round(total / scored), bands, topFixes };
}
