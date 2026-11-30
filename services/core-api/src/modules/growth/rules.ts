// Growth's rules (docs/design/growth.md): who may be referred (G1), what a reward or an earning is
// worth under the programme's settings, what a points coupon may take (G4), and which points
// expire, oldest first (G3). Pure: the service applies them under its locks.

export const REFERRAL_KINDS = ['customer', 'trade', 'vendor'] as const;
export type ReferralKind = (typeof REFERRAL_KINDS)[number];
export const REFERRAL_STATUSES = ['attributed', 'qualified', 'rewarded', 'void'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];
export const POINT_REASONS = [
  'earned',
  'referral',
  'redeemed',
  'expired',
  'reversed',
  'restored',
] as const;
export type PointReason = (typeof POINT_REASONS)[number];

const DAY_MS = 86_400_000;
/** G1: a code is used within this long of the account's creation, else the account existed. */
export const CLAIM_WINDOW_MS = 7 * DAY_MS;
/** How long a reward or points coupon runs (G4). */
export const COUPON_DAYS = 30;
/** G4: points pay at most a fifth of the goods, so their coupon needs goods of five times it. */
export const POINTS_GOODS_MULTIPLE = 5n;
/** A referrer with this many rewards in 30 days waits for Ops before the next (§3). */
export const REVIEW_AFTER_REWARDS = 20;
export const REVIEW_WINDOW_MS = 30 * DAY_MS;
/** Referral codes: no letters or digits that read alike (0/O, 1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
export const REFERRAL_CODE = /^[A-Z2-9]{8}$/;

/** The programme's settings (G6); Ops change them, each change a new version. */
export interface ProgrammeSettings {
  /** A customer referral: each party's coupon, and the order both need first. */
  customerRewardPaise: bigint;
  customerMinOrderPaise: bigint;
  /** A vendor referral: the referrer's materials coupon, and the order it needs. */
  vendorRewardPaise: bigint;
  vendorMinOrderPaise: bigint;
  /** A trade referral: points for each of the two trade accounts. */
  tradeReferralPoints: number;
  /** Trade points: earned per ₹100 of goods paid for, worth this each, expiring after. */
  earnPointsPer100: number;
  pointValuePaise: bigint;
  pointsExpiryMonths: number;
  /** The fewest points a redemption takes. */
  minRedeemPoints: number;
}

/** Q1's defaults, until Ops set the programme. */
export const DEFAULT_SETTINGS: ProgrammeSettings = {
  customerRewardPaise: 25_000n,
  customerMinOrderPaise: 200_000n,
  vendorRewardPaise: 100_000n,
  vendorMinOrderPaise: 500_000n,
  tradeReferralPoints: 250,
  earnPointsPer100: 1,
  pointValuePaise: 100n,
  pointsExpiryMonths: 12,
  minRedeemPoints: 100,
};

/** A referral code from `pick(n)`, a uniform random index below n. */
export const referralCode = (pick: (n: number) => number): string =>
  Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[pick(CODE_ALPHABET.length)]).join('');

export type ReferralRefusal =
  'REFERRAL_SELF' | 'REFERRAL_TAKEN' | 'REFERRAL_EXISTING_ACCOUNT' | 'REFERRAL_WRONG_KIND';

/**
 * G1: whether `claimer` may use the code. A customer code refers a person; a trade or vendor
 * code refers an organisation of that kind. Never oneself, never one's own organisation, once
 * per person or organisation, and only for an account made within the claim window.
 */
export function referralRefusal(input: {
  code: { ownerKind: ReferralKind; ownerUserId: string; ownerOrgId: string | null };
  claimer: { kind: ReferralKind; userId: string; orgId: string | null; memberOf: string[] };
  /** When the referred account (the person, or the organisation) was made. */
  createdAt: Date;
  alreadyReferred: boolean;
  /** The referred organisation has a member of the referring one, or the code's sharer. */
  sharesMembers?: boolean | undefined;
  now: Date;
  /** G1's window in force (a setting). */
  claimWindowMs?: number | undefined;
}): ReferralRefusal | null {
  const { code, claimer } = input;
  if (code.ownerKind !== claimer.kind) return 'REFERRAL_WRONG_KIND';
  if (code.ownerUserId === claimer.userId) return 'REFERRAL_SELF';
  if (code.ownerOrgId !== null && code.ownerOrgId === claimer.orgId) return 'REFERRAL_SELF';
  if (code.ownerOrgId !== null && claimer.memberOf.includes(code.ownerOrgId)) {
    return 'REFERRAL_SELF';
  }
  if (input.sharesMembers) return 'REFERRAL_SELF';
  if (input.alreadyReferred) return 'REFERRAL_TAKEN';
  if (input.now.getTime() - input.createdAt.getTime() > (input.claimWindowMs ?? CLAIM_WINDOW_MS)) {
    return 'REFERRAL_EXISTING_ACCOUNT';
  }
  return null;
}

/** Points earned on goods paid for: whole ₹100s only. */
export const pointsFor = (paidGoodsPaise: bigint, settings: ProgrammeSettings): number =>
  paidGoodsPaise <= 0n ? 0 : Number(paidGoodsPaise / 10_000n) * settings.earnPointsPer100;

/** G4: a redemption's coupon: worth the points, needing goods of five times that. */
export function redemptionCoupon(
  points: number,
  settings: ProgrammeSettings,
  goodsMultiple = POINTS_GOODS_MULTIPLE,
) {
  const amountPaise = BigInt(points) * settings.pointValuePaise;
  return { amountPaise, minGoodsPaise: amountPaise * goodsMultiple };
}

/** When points earned now expire. */
export function expiryOf(at: Date, settings: ProgrammeSettings): Date {
  const out = new Date(at);
  out.setUTCMonth(out.getUTCMonth() + settings.pointsExpiryMonths);
  return out;
}

export interface PointMovement {
  delta: number;
  reason: PointReason;
  expiresAt: Date | null;
}

/**
 * G3, oldest first: the points of lots due by `now` that nothing has used yet. Redemptions,
 * expiries and reversals use the oldest lots first; restored points give their use back.
 */
export function pointsToExpire(movements: readonly PointMovement[], now: Date): number {
  const due = movements
    .filter((m) => m.delta > 0 && m.expiresAt !== null && m.expiresAt.getTime() <= now.getTime())
    .reduce((sum, m) => sum + m.delta, 0);
  const used =
    movements.filter((m) => m.delta < 0).reduce((sum, m) => sum - m.delta, 0) -
    movements.filter((m) => m.reason === 'restored').reduce((sum, m) => sum + m.delta, 0);
  return Math.max(0, due - used);
}

/** The next lot to expire and how much of it is left, for the points page. */
export function nextExpiry(
  movements: readonly PointMovement[],
  now: Date,
): { points: number; at: Date } | null {
  const lots = movements
    .filter((m) => m.delta > 0 && m.expiresAt !== null)
    .sort((a, b) => a.expiresAt!.getTime() - b.expiresAt!.getTime());
  let used =
    movements.filter((m) => m.delta < 0).reduce((sum, m) => sum - m.delta, 0) -
    movements.filter((m) => m.reason === 'restored').reduce((sum, m) => sum + m.delta, 0);
  for (const lot of lots) {
    const left = lot.delta - Math.min(used, lot.delta);
    used = Math.max(0, used - lot.delta);
    if (left > 0 && lot.expiresAt!.getTime() > now.getTime()) {
      return { points: left, at: lot.expiresAt! };
    }
  }
  return null;
}
