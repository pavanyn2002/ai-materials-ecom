// Promotions, evaluated (docs/design/promotions.md §4): which promotions a cart gets and how each
// is spread over its lines and seller orders, to the paisa. Pure: the service reads promotions and
// usage, Commerce prices the cart; this decides. Property-tested (P1, P2, P6).
import { AppError } from '@platform/kernel';
import { pct } from './compute';
import { subventionPaise } from './emi';

/** `no_cost_emi` pays the interest of an EMI plan the customer picks (financing.md §4). */
export const PROMOTION_KINDS = ['coupon', 'automatic', 'first_order', 'no_cost_emi'] as const;
export type PromotionKind = (typeof PROMOTION_KINDS)[number];
export const PROMOTION_STATUSES = ['draft', 'active', 'paused', 'ended'] as const;
/** Who pays a promotion (seller-promotions.md S1): {Brand} (U4) or the seller itself (W6). */
export const PROMOTION_FUNDERS = ['brand', 'seller'] as const;
export type PromotionFunder = (typeof PROMOTION_FUNDERS)[number];
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

/** P6: what the customer pays for a seller order, at least (the setting's default and floor). */
export const MIN_PAY_PAISE = 100n;
/** The deepest percentage a promotion may give: the setting's default and the hard bound. */
export const MAX_BENEFIT_BPS = 9_000;
export const COUPON_CODE = /^[A-Z0-9]{4,20}$/;
/** A reward coupon's code: no letters or digits that read alike (0/O, 1/I/L). */
export const REWARD_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REWARD_CODE_LENGTH = 12;
/** The EMI plan lengths a no-cost promotion may cover (financing.md Q3). */
export const EMI_TENURES = [3, 6, 9, 12, 18, 24] as const;
/** The most plan lengths one no-cost EMI promotion covers: the setting's default. */
export const MAX_EMI_TENURES = 6;
/**
 * The database's hard bound on plan lengths a promotion covers (adaptability.md §7, 0132), and the
 * route's: headroom above `EMI_TENURES.length`, where `pricing.promotions.max_emi_tenures` stops.
 */
export const EMI_TENURES_CEILING = 12;

/** A reward coupon's code from `pick(n)`, a uniform random index below n. */
export const rewardCode = (pick: (n: number) => number): string =>
  Array.from(
    { length: REWARD_CODE_LENGTH },
    () => REWARD_CODE_ALPHABET[pick(REWARD_CODE_ALPHABET.length)],
  ).join('');

export interface PromotionTerms {
  id: string;
  kind: PromotionKind;
  name: string;
  code: string | null;
  benefit:
    | { kind: 'percent'; bps: number; capPaise: bigint | null }
    | { kind: 'amount'; paise: bigint }
    /** No-cost EMI: the interest of the chosen plan, for these plan lengths (financing.md §4). */
    | { kind: 'subvention'; tenures: readonly number[] };
  minGoodsPaise: bigint;
  /** `offers` only for a seller's promotion (seller-promotions.md S2). */
  scope: {
    categories?: readonly string[];
    brands?: readonly string[];
    offers?: readonly string[];
  };
  startsAt: Date;
  endsAt: Date;
  status: PromotionStatus;
  /** Only this customer may use it (a reward coupon), or anyone. */
  ownerRef: string | null;
}

/** A cart line as promotions see it: its goods with GST, and what it is. */
export interface PromoLine {
  /** Unique in the cart (the variant). */
  key: string;
  /** Its seller order (the consignment key). */
  orderKey: string;
  grossPaise: bigint;
  /** The line's category and its ancestors. */
  categoryIds: readonly string[];
  brand: string;
}

/** Who is buying, for limits and the first order. */
export interface PromoCustomer {
  id: string;
  /** No paid marketplace order yet. */
  firstOrder: boolean;
  /** Uses so far per promotion (reserved or confirmed). */
  usesOf: (promotionId: string) => number;
}

export interface PromotionLimits {
  perCustomer: number;
  totalUses: number | null;
  usesSoFar: number;
  budgetPaise: bigint;
  /** Reserved and spent less what came back. */
  committedPaise: bigint;
}

export interface AppliedPromotion {
  promotionId: string;
  kind: PromotionKind;
  name: string;
  code: string | null;
  amountPaise: bigint;
  /** Each eligible line's share, by line key; they add up to `amountPaise`. */
  lines: Map<string, bigint>;
}

export interface Evaluation {
  applied: AppliedPromotion[];
  /** Each line's discount from every promotion, by line key. */
  lineDiscounts: Map<string, bigint>;
  /** Each seller order's contribution: the sum of its lines' discounts (P2). */
  orderContributions: Map<string, bigint>;
  discountPaise: bigint;
  /** Why the coupon typed does not apply, when it does not. */
  couponRefusal: CouponRefusal | null;
}

export const COUPON_REFUSALS = [
  'COUPON_UNKNOWN',
  'COUPON_ENDED',
  'COUPON_USED',
  'COUPON_MINIMUM',
  'COUPON_NOT_YOURS',
  'COUPON_NOT_FOR_THESE',
] as const;
export type CouponRefusal = (typeof COUPON_REFUSALS)[number];

const live = (p: PromotionTerms, at: Date) =>
  p.status === 'active' &&
  p.startsAt.getTime() <= at.getTime() &&
  at.getTime() < p.endsAt.getTime();

/** The lines a promotion covers: every line, or those in its categories or brands. */
export function eligibleLines(p: PromotionTerms, lines: readonly PromoLine[]): PromoLine[] {
  const { categories = [], brands = [] } = p.scope;
  if (categories.length === 0 && brands.length === 0) return [...lines];
  return lines.filter(
    (l) =>
      l.categoryIds.some((c) => categories.includes(c)) ||
      brands.some((b) => b.toLowerCase() === l.brand.toLowerCase()),
  );
}

/** What a promotion takes off its eligible goods, before any order's floor. */
export function benefitOf(p: PromotionTerms, eligibleGoodsPaise: bigint): bigint {
  if (eligibleGoodsPaise <= 0n) return 0n;
  // A subvention depends on the plan chosen; evaluate() computes it (financing.md §4).
  if (p.benefit.kind === 'subvention') return 0n;
  if (p.benefit.kind === 'amount') {
    return p.benefit.paise < eligibleGoodsPaise ? p.benefit.paise : eligibleGoodsPaise;
  }
  const off = pct(eligibleGoodsPaise, BigInt(p.benefit.bps));
  return p.benefit.capPaise !== null && off > p.benefit.capPaise ? p.benefit.capPaise : off;
}

/**
 * An amount over lines in proportion to their gross, to the paisa: the floor of each share, then
 * the paise left one each to the largest remainders, ties by line key.
 */
export function spread(amountPaise: bigint, lines: readonly PromoLine[]): Map<string, bigint> {
  const out = new Map<string, bigint>();
  const total = lines.reduce((sum, l) => sum + l.grossPaise, 0n);
  if (amountPaise <= 0n || total <= 0n) return out;
  const shares = lines.map((l) => {
    const exact = amountPaise * l.grossPaise;
    return { key: l.key, floor: exact / total, remainder: exact % total };
  });
  let left = amountPaise - shares.reduce((sum, s) => sum + s.floor, 0n);
  const order = [...shares].sort((a, b) =>
    a.remainder === b.remainder ? a.key.localeCompare(b.key) : a.remainder > b.remainder ? -1 : 1,
  );
  for (const share of order) {
    const extra = left > 0n ? 1n : 0n;
    left -= extra;
    out.set(share.key, share.floor + extra);
  }
  return out;
}

const sumOf = (values: Iterable<bigint>) => [...values].reduce((sum, v) => sum + v, 0n);

/** Whether a promotion's limits allow one more use of this amount for this customer. */
export function withinLimits(
  limits: PromotionLimits,
  customerUses: number,
  amountPaise: bigint,
): boolean {
  if (customerUses >= limits.perCustomer) return false;
  if (limits.totalUses !== null && limits.usesSoFar >= limits.totalUses) return false;
  return limits.committedPaise + amountPaise <= limits.budgetPaise;
}

function couponRefusal(
  p: PromotionTerms | undefined,
  lines: readonly PromoLine[],
  customer: PromoCustomer,
  limits: PromotionLimits | undefined,
  at: Date,
): CouponRefusal | null {
  if (!p || p.kind !== 'coupon') return 'COUPON_UNKNOWN';
  if (!live(p, at)) {
    // R2-70 (SHOP-2): a coupon not yet out (a draft, or one still to start) is not named.
    return p.status === 'draft' || at.getTime() < p.startsAt.getTime()
      ? 'COUPON_UNKNOWN'
      : 'COUPON_ENDED';
  }
  if (p.ownerRef !== null && p.ownerRef !== customer.id) return 'COUPON_NOT_YOURS';
  const eligible = eligibleLines(p, lines);
  if (eligible.length === 0) return 'COUPON_NOT_FOR_THESE';
  if (sumOf(eligible.map((l) => l.grossPaise)) < p.minGoodsPaise) return 'COUPON_MINIMUM';
  const amount = benefitOf(p, sumOf(eligible.map((l) => l.grossPaise)));
  if (!limits || !withinLimits(limits, customer.usesOf(p.id), amount)) return 'COUPON_USED';
  return null;
}

/**
 * P1, P6: the best live automatic or first-order promotion the cart qualifies for, and the coupon
 * typed if it applies; each spread over its lines; then each seller order capped so the customer
 * pays at least ₹1 for it, the cut taken from that order's lines (the last promotion first).
 */
export function evaluate(input: {
  lines: readonly PromoLine[];
  promotions: readonly PromotionTerms[];
  limits: ReadonlyMap<string, PromotionLimits>;
  customer: PromoCustomer;
  coupon: string | null;
  at: Date;
  /** P6's least payment per seller order in force at t (a setting). */
  minPayPaise?: bigint | undefined;
  /**
   * The EMI plan the customer picked at checkout (financing.md §4): a live `no_cost_emi`
   * promotion covering its length pays its interest on the eligible goods.
   */
  emi?: { tenureMonths: number; annualRateBps: number } | undefined;
}): Evaluation {
  const { lines, customer, at } = input;
  const minPay = input.minPayPaise ?? MIN_PAY_PAISE;
  const candidates: AppliedPromotion[] = [];
  const offer = (p: PromotionTerms): AppliedPromotion | null => {
    const eligible = eligibleLines(p, lines);
    const goods = sumOf(eligible.map((l) => l.grossPaise));
    if (eligible.length === 0 || goods < p.minGoodsPaise) return null;
    const amount = benefitOf(p, goods);
    const limits = input.limits.get(p.id);
    if (amount <= 0n || !limits || !withinLimits(limits, customer.usesOf(p.id), amount)) {
      return null;
    }
    return {
      promotionId: p.id,
      kind: p.kind,
      name: p.name,
      code: p.code,
      amountPaise: amount,
      lines: spread(amount, eligible),
    };
  };

  const automatic = input.promotions
    .filter(
      (p) =>
        live(p, at) &&
        (p.kind === 'automatic' || (p.kind === 'first_order' && customer.firstOrder)),
    )
    .filter((p) => p.ownerRef === null || p.ownerRef === customer.id)
    .map((p) => ({ p, applied: offer(p) }))
    .filter((x): x is { p: PromotionTerms; applied: AppliedPromotion } => x.applied !== null)
    .sort(
      (a, b) =>
        Number(b.applied.amountPaise - a.applied.amountPaise) ||
        a.p.startsAt.getTime() - b.p.startsAt.getTime() ||
        a.p.id.localeCompare(b.p.id),
    )[0];
  if (automatic) candidates.push(automatic.applied);

  let refusal: CouponRefusal | null = null;
  if (input.coupon !== null) {
    const code = input.coupon.trim().toUpperCase();
    const p = input.promotions.find((x) => x.kind === 'coupon' && x.code === code);
    refusal = couponRefusal(p, lines, customer, p ? input.limits.get(p.id) : undefined, at);
    const applied = refusal === null && p ? offer(p) : null;
    if (applied) candidates.push(applied);
  }

  /**
   * financing.md §4: the subvention of the plan on what the eligible lines still cost after the
   * other promotions, from the earliest live no-cost promotion covering the plan's length that
   * takes it within its limits.
   */
  function noCostEmi(
    emi: { tenureMonths: number; annualRateBps: number },
    before: readonly AppliedPromotion[],
  ): AppliedPromotion | null {
    const covering = input.promotions
      .filter(
        (p) =>
          p.kind === 'no_cost_emi' &&
          p.benefit.kind === 'subvention' &&
          p.benefit.tenures.includes(emi.tenureMonths) &&
          live(p, at) &&
          (p.ownerRef === null || p.ownerRef === customer.id),
      )
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id));
    for (const p of covering) {
      const eligible = eligibleLines(p, lines);
      if (sumOf(eligible.map((l) => l.grossPaise)) < p.minGoodsPaise) continue;
      const left = eligible
        .map((l) => ({
          ...l,
          grossPaise: l.grossPaise - sumOf(before.map((a) => a.lines.get(l.key) ?? 0n)),
        }))
        .filter((l) => l.grossPaise > 0n);
      const amount = subventionPaise(sumOf(left.map((l) => l.grossPaise)), emi);
      const limits = input.limits.get(p.id);
      if (amount <= 0n || !limits || !withinLimits(limits, customer.usesOf(p.id), amount)) {
        continue;
      }
      return {
        promotionId: p.id,
        kind: p.kind,
        name: p.name,
        code: p.code,
        amountPaise: amount,
        lines: spread(amount, left),
      };
    }
    return null;
  }
  const noCost = input.emi ? noCostEmi(input.emi, candidates) : null;
  if (noCost) candidates.push(noCost);

  // Each line keeps a paisa for the customer, so refunding any line returns something to source:
  // where promotions together pass that, the later promotion gives way on that line.
  for (const l of lines) {
    let excess = sumOf(candidates.map((a) => a.lines.get(l.key) ?? 0n)) - (l.grossPaise - 1n);
    for (const applied of [...candidates].reverse()) {
      if (excess <= 0n) break;
      const share = applied.lines.get(l.key) ?? 0n;
      const cut = share < excess ? share : excess;
      applied.lines.set(l.key, share - cut);
      applied.amountPaise -= cut;
      excess -= cut;
    }
  }

  // P6: each seller order keeps at least ₹1 for the customer to pay.
  const grossOf = new Map<string, bigint>();
  for (const l of lines) grossOf.set(l.orderKey, (grossOf.get(l.orderKey) ?? 0n) + l.grossPaise);
  const orderOf = new Map(lines.map((l) => [l.key, l.orderKey]));
  for (const [orderKey, gross] of grossOf) {
    let excess =
      sumOf(
        candidates.flatMap((a) =>
          [...a.lines].filter(([k]) => orderOf.get(k) === orderKey).map(([, v]) => v),
        ),
      ) -
      (gross - minPay);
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
  const lineDiscounts = new Map<string, bigint>();
  for (const a of applied) {
    for (const [key, share] of a.lines)
      lineDiscounts.set(key, (lineDiscounts.get(key) ?? 0n) + share);
  }
  const orderContributions = new Map<string, bigint>();
  for (const [key, discount] of lineDiscounts) {
    const orderKey = orderOf.get(key)!;
    orderContributions.set(orderKey, (orderContributions.get(orderKey) ?? 0n) + discount);
  }
  return {
    applied,
    lineDiscounts,
    orderContributions,
    discountPaise: sumOf(applied.map((a) => a.amountPaise)),
    couponRefusal: refusal,
  };
}

/** A promotion as Ops write it, checked before it is saved, under the deepest percentage in force. */
export function checkTerms(
  terms: Omit<PromotionTerms, 'id' | 'status'>,
  maxBenefitBps = MAX_BENEFIT_BPS,
  maxEmiTenures = MAX_EMI_TENURES,
): void {
  const refuse = (message: string) => new AppError('PROMOTION_INVALID', 422, message);
  if (terms.kind === 'coupon' && (terms.code === null || !COUPON_CODE.test(terms.code))) {
    throw refuse('A coupon has a code of 4 to 20 capital letters and digits.');
  }
  if (terms.kind !== 'coupon' && terms.code !== null) {
    throw refuse('Only a coupon has a code.');
  }
  if ((terms.kind === 'no_cost_emi') !== (terms.benefit.kind === 'subvention')) {
    throw refuse('No-cost EMI pays the interest of a plan, and only it does.');
  }
  if (terms.benefit.kind === 'subvention') {
    const { tenures } = terms.benefit;
    if (
      tenures.length === 0 ||
      new Set(tenures).size !== tenures.length ||
      tenures.some((t) => !(EMI_TENURES as readonly number[]).includes(t))
    ) {
      throw refuse(`Choose plan lengths from ${EMI_TENURES.join(', ')} months, each once.`);
    }
    if (tenures.length > maxEmiTenures) {
      throw refuse(`Choose at most ${maxEmiTenures} plan lengths.`);
    }
  } else if (terms.benefit.kind === 'percent') {
    if (terms.benefit.bps < 1 || terms.benefit.bps > maxBenefitBps) {
      throw refuse(`A percentage is above 0% and at most ${maxBenefitBps / 100}%.`);
    }
    if (terms.benefit.capPaise !== null && terms.benefit.capPaise <= 0n) {
      throw refuse('A cap is above zero.');
    }
  } else if (terms.benefit.paise <= 0n) {
    throw refuse('A fixed discount is above zero.');
  }
  if (terms.minGoodsPaise < 0n) throw refuse('A minimum is zero or more.');
  if (terms.endsAt.getTime() <= terms.startsAt.getTime()) throw refuse('It ends after it starts.');
}
