// Seller-funded promotions, evaluated (docs/design/seller-promotions.md §4): a seller's own
// discount on its own goods, taken off each line's value before GST, so the seller's invoice, its
// taxable value, its hold and its 194-O gross fall with it (W6, s.15(3)(a)). Pure: the service
// reads the sellers' promotions and usage, Commerce prices the cart; this decides. It runs before
// {Brand}'s promotions, which then see the discounted lines (S4). Property-tested.
import { createHash } from 'node:crypto';
import { AppError } from '@platform/kernel';
import {
  benefitOf,
  checkTerms,
  MIN_PAY_PAISE,
  spread,
  withinLimits,
  type AppliedPromotion,
  type CouponRefusal,
  type PromoCustomer,
  type PromotionLimits,
  type PromotionTerms,
} from './promotion-rules';

/** The kinds a seller may run (S1): a coupon or an automatic discount on its goods. */
export const SELLER_PROMOTION_KINDS = ['coupon', 'automatic'] as const;
/** S2: at most this many of its offers in one promotion's scope. */
export const MAX_SELLER_SCOPE_OFFERS = 50;
/** S8: at most this many coupons of one seller not ended (drafts, running, paused). */
export const MAX_SELLER_COUPONS = 20;
/** S8: the digits a seller's code prefix starts with; {Brand}'s codes start with a letter. */
const PREFIX_DIGITS = '23456789';
/** S8: the rest of a prefix, from the reward codes' alphabet (no 0/O, 1/I/L). */
const PREFIX_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * S8: a seller's coupon codes start with its own four characters, a digit then three from the
 * reward alphabet, derived from its organisation id: a seller cannot take {Brand}'s codes (which
 * start with a letter) nor another seller's (another prefix, but for a rare shared one).
 */
export function sellerCodePrefix(sellerOrgId: string): string {
  const digest = createHash('sha256').update(sellerOrgId).digest();
  return (
    PREFIX_DIGITS[digest[0]! % PREFIX_DIGITS.length]! +
    [1, 2, 3].map((i) => PREFIX_LETTERS[digest[i]! % PREFIX_LETTERS.length]).join('')
  );
}

/** S8: {Brand}'s codes start with a letter; a code starting with a digit is a seller's. */
export const isSellerCodeSpace = (code: string): boolean => /^[0-9]/.test(code);

/** A seller's promotion: {Brand}'s terms, with the seller and its offers as the scope. */
export interface SellerPromotionTerms extends PromotionTerms {
  sellerOrgId: string;
}

/** A cart line as a seller's promotion sees it. */
export interface SellerPromoLine {
  /** Unique in the cart: its seller order and its variant. */
  key: string;
  /** Its seller order (the consignment key). */
  orderKey: string;
  sellerOrgId: string;
  offerId: string;
  /** Its value before GST, after any trade-tier discount: what the discount comes off. */
  valuePaise: bigint;
}

export interface AppliedSellerPromotion extends AppliedPromotion {
  sellerOrgId: string;
}

export interface SellerEvaluation {
  applied: AppliedSellerPromotion[];
  /** Each line's discount before GST, from every seller promotion, by line key. */
  lineDiscounts: Map<string, bigint>;
  /** The code typed is a seller's coupon (applied or refused): {Brand}'s evaluation skips it. */
  couponIsSellers: boolean;
  /** Why the seller's coupon typed does not apply, when it is one and does not. */
  couponRefusal: CouponRefusal | null;
}

export const NO_SELLER_DISCOUNTS: SellerEvaluation = {
  applied: [],
  lineDiscounts: new Map(),
  couponIsSellers: false,
  couponRefusal: null,
};

const live = (p: PromotionTerms, at: Date) =>
  p.status === 'active' &&
  p.startsAt.getTime() <= at.getTime() &&
  at.getTime() < p.endsAt.getTime();

const sumOf = (values: Iterable<bigint>) => [...values].reduce((sum, v) => sum + v, 0n);

/** S2: the lines a seller's promotion covers: its own, of the offers named (or all its own). */
export function sellerEligibleLines(
  p: SellerPromotionTerms,
  lines: readonly SellerPromoLine[],
): SellerPromoLine[] {
  const offers = p.scope.offers ?? [];
  return lines.filter(
    (l) => l.sellerOrgId === p.sellerOrgId && (offers.length === 0 || offers.includes(l.offerId)),
  );
}

const asPromoLines = (lines: readonly SellerPromoLine[]) =>
  lines.map((l) => ({
    key: l.key,
    orderKey: l.orderKey,
    grossPaise: l.valuePaise,
    categoryIds: [],
    brand: '',
  }));

/**
 * S3, S4: per seller, its best live automatic discount and the coupon typed if it is that
 * seller's; each spread over its lines by value; then every line keeps a paisa of taxable value
 * and every seller order keeps at least the least payment (P6), the later promotion giving way.
 */
export function evaluateSellers(input: {
  lines: readonly SellerPromoLine[];
  /** Sellers' promotions only. */
  promotions: readonly SellerPromotionTerms[];
  limits: ReadonlyMap<string, PromotionLimits>;
  customer: PromoCustomer;
  coupon: string | null;
  at: Date;
  minPayPaise?: bigint | undefined;
}): SellerEvaluation {
  const { lines, customer, at } = input;
  const minPay = input.minPayPaise ?? MIN_PAY_PAISE;
  const offer = (p: SellerPromotionTerms): AppliedSellerPromotion | null => {
    const eligible = sellerEligibleLines(p, lines);
    const value = sumOf(eligible.map((l) => l.valuePaise));
    if (eligible.length === 0 || value < p.minGoodsPaise) return null;
    const amount = benefitOf(p, value);
    const limits = input.limits.get(p.id);
    if (amount <= 0n || !limits || !withinLimits(limits, customer.usesOf(p.id), amount)) {
      return null;
    }
    return {
      promotionId: p.id,
      kind: p.kind,
      name: p.name,
      code: p.code,
      sellerOrgId: p.sellerOrgId,
      amountPaise: amount,
      lines: spread(amount, asPromoLines(eligible)),
    };
  };

  const candidates: AppliedSellerPromotion[] = [];
  const sellers = [...new Set(lines.map((l) => l.sellerOrgId))].sort();
  for (const seller of sellers) {
    const best = input.promotions
      .filter((p) => p.sellerOrgId === seller && p.kind === 'automatic' && live(p, at))
      .map((p) => ({ p, applied: offer(p) }))
      .filter((x): x is { p: SellerPromotionTerms; applied: AppliedSellerPromotion } => !!x.applied)
      .sort(
        (a, b) =>
          Number(b.applied.amountPaise - a.applied.amountPaise) ||
          a.p.startsAt.getTime() - b.p.startsAt.getTime() ||
          a.p.id.localeCompare(b.p.id),
      )[0];
    if (best) candidates.push(best.applied);
  }

  let couponIsSellers = false;
  let refusal: CouponRefusal | null = null;
  if (input.coupon !== null) {
    const code = input.coupon.trim().toUpperCase();
    const p = input.promotions.find((x) => x.kind === 'coupon' && x.code === code);
    if (p) {
      couponIsSellers = true;
      const eligible = sellerEligibleLines(p, lines);
      const value = sumOf(eligible.map((l) => l.valuePaise));
      const limits = input.limits.get(p.id);
      refusal = !live(p, at)
        ? 'COUPON_ENDED'
        : eligible.length === 0
          ? 'COUPON_NOT_FOR_THESE'
          : value < p.minGoodsPaise
            ? 'COUPON_MINIMUM'
            : !limits || !withinLimits(limits, customer.usesOf(p.id), benefitOf(p, value))
              ? 'COUPON_USED'
              : null;
      const applied = refusal === null ? offer(p) : null;
      if (applied) candidates.push(applied);
    }
  }

  // Each line keeps a paisa of taxable value (an invoice line is never zero).
  for (const l of lines) {
    let excess = sumOf(candidates.map((a) => a.lines.get(l.key) ?? 0n)) - (l.valuePaise - 1n);
    for (const applied of [...candidates].reverse()) {
      if (excess <= 0n) break;
      const share = applied.lines.get(l.key) ?? 0n;
      const cut = share < excess ? share : excess;
      applied.lines.set(l.key, share - cut);
      applied.amountPaise -= cut;
      excess -= cut;
    }
  }
  // P6: each seller order keeps at least the least payment before GST.
  const valueOf = new Map<string, bigint>();
  for (const l of lines) valueOf.set(l.orderKey, (valueOf.get(l.orderKey) ?? 0n) + l.valuePaise);
  const orderOf = new Map(lines.map((l) => [l.key, l.orderKey]));
  for (const [orderKey, value] of valueOf) {
    let excess =
      sumOf(
        candidates.flatMap((a) =>
          [...a.lines].filter(([k]) => orderOf.get(k) === orderKey).map(([, v]) => v),
        ),
      ) - (value > minPay ? value - minPay : 0n);
    for (const applied of [...candidates].reverse()) {
      if (excess <= 0n) break;
      for (const [key, share] of [...applied.lines].sort(([a], [b]) => b.localeCompare(a))) {
        if (excess <= 0n) break;
        if (orderOf.get(key) !== orderKey || share === 0n) continue;
        const cut = share < excess ? share : excess;
        applied.lines.set(key, share - cut);
        applied.amountPaise -= cut;
        excess -= cut;
      }
    }
  }

  const applied = candidates.filter((a) => a.amountPaise > 0n);
  for (const a of applied) {
    for (const [key, share] of [...a.lines]) if (share === 0n) a.lines.delete(key);
  }
  const lineDiscounts = new Map<string, bigint>();
  for (const a of applied) {
    for (const [key, share] of a.lines) {
      lineDiscounts.set(key, (lineDiscounts.get(key) ?? 0n) + share);
    }
  }
  return { applied, lineDiscounts, couponIsSellers, couponRefusal: refusal };
}

/** Each line's seller shares by promotion, for the order line (S5). */
export function sellerSharesOf(
  evaluation: SellerEvaluation,
  lineKey: string,
): Record<string, string> | undefined {
  const parts = evaluation.applied.flatMap((a) => {
    const share = a.lines.get(lineKey) ?? 0n;
    return share > 0n ? [[a.promotionId, String(share)] as const] : [];
  });
  return parts.length > 0 ? Object.fromEntries(parts) : undefined;
}

/**
 * S1, S2: a seller's terms, checked as {Brand}'s are, and: a coupon or an automatic discount, by
 * percentage or amount, for anyone, scoped to its own offers only.
 */
export function checkSellerTerms(
  terms: Omit<PromotionTerms, 'id' | 'status'>,
  sellerOrgId: string,
  maxBenefitBps?: number,
): void {
  const refuse = (message: string) => new AppError('PROMOTION_INVALID', 422, message);
  const prefix = sellerCodePrefix(sellerOrgId);
  if (terms.code !== null && !(terms.code.startsWith(prefix) && terms.code.length >= 6)) {
    throw refuse(`Your coupon codes start with ${prefix} and have 2 to 16 more letters or digits.`);
  }
  if (!(SELLER_PROMOTION_KINDS as readonly string[]).includes(terms.kind)) {
    throw refuse('A seller runs a coupon or an automatic discount.');
  }
  if (terms.ownerRef !== null) throw refuse('A seller’s promotion is for every customer.');
  if ((terms.scope.categories ?? []).length > 0 || (terms.scope.brands ?? []).length > 0) {
    throw refuse('A seller’s promotion covers its own offers; name them, or none for all.');
  }
  const offers = terms.scope.offers ?? [];
  if (offers.length > MAX_SELLER_SCOPE_OFFERS || new Set(offers).size !== offers.length) {
    throw refuse(`Name up to ${MAX_SELLER_SCOPE_OFFERS} of your offers, each once.`);
  }
  checkTerms(terms, maxBenefitBps);
}
