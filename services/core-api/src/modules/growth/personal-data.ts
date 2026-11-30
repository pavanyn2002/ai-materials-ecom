// Growth's part in a person's data rights (docs/design/data-rights.md §6; growth.md §2,
// style-quiz.md ST7, supplier-invites.md V2, recommendations.md).
// Export: their referral codes, the referrals naming them (their side only: never who they
// referred or who referred them, nor the other party's coupon or order), their style profile and
// the seller invite that brought them.
// Erasure:
// - style profile: delete (personalisation only, ST7);
// - supplier invite attribution: delete (only the seller's invitee list and Ops' fast track read
//   it; the seller's own orders are Commerce's);
// - their own customer referral code: delete when no referral used it; one a referral used is kept
//   for that referral (its code id) and retired, its code replaced with one nobody was given, so
//   the code they shared no longer works: detach. An organisation's code, which names the member
//   who first opened it, is the organisation's (data-rights.md Q9) and stays;
// - referrals naming them, as referrer or referred: kept, naming them only by id (the other
//   party's referral too, G1). Rewarded ones made coupons, discounts on invoices: hold (tax);
// - trade points belong to the trade account (an organisation), not the person: untouched;
// - {Brand} Certified attempts, checks and badges (certification.md) are the business's, naming the
//   member who took the test by id only, as an organisation's code is (Q9): untouched.
// Recommendations hold nobody's data (pairs of products bought together, counted).
// Blocks nothing.
import { createHash } from 'node:crypto';
import {
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import { referralCode } from './rules';
import {
  growthReferralCodes as codes,
  growthReferrals as referrals,
  growthStyleProfiles as profiles,
  growthSupplierAttributions as attributions,
} from './schema';

/**
 * The code a retired referral code takes: made from its id, so erasing again writes the same one
 * and changes nothing. Nobody was given it; a clash with a live code (1 in 10^11) fails the
 * erasure, which is retried.
 */
function retiredCode(id: string): string {
  const bytes = createHash('sha256').update(`retired:${id}`).digest();
  let next = 0;
  return referralCode((n) => (bytes[next++] ?? 0) % n);
}

const theirs = (userId: string) =>
  or(eq(referrals.referrerUserId, userId), eq(referrals.referredUserId, userId));

async function exportOf(db: Db, userId: string): Promise<PersonalRecords> {
  const [ownCodes, named, profile, invited] = await Promise.all([
    db.select().from(codes).where(eq(codes.ownerUserId, userId)).orderBy(asc(codes.createdAt)),
    db.select().from(referrals).where(theirs(userId)).orderBy(asc(referrals.createdAt)),
    db.select().from(profiles).where(eq(profiles.userId, userId)),
    db.select().from(attributions).where(eq(attributions.userId, userId)),
  ]);
  // Their side of each referral: the other party's ids, order and coupon stay out (I2).
  const sides = named.map((r) => {
    const referrer = r.referrerUserId === userId;
    return {
      id: r.id,
      kind: r.kind,
      role: referrer ? 'referrer' : 'referred',
      status: r.status,
      couponId: referrer ? r.referrerCouponId : r.referredCouponId,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  });
  return {
    referral_codes: safeRows(ownCodes),
    referrals: safeRows(sides),
    style_profile: safeRows(profile),
    supplier_invite: safeRows(invited),
  };
}

/** Deletes their unused customer code, and retires one a referral used. */
async function eraseCodes(tx: Tx, userId: string) {
  const own = await tx
    .select({ id: codes.id, code: codes.code })
    .from(codes)
    .where(and(eq(codes.ownerUserId, userId), isNull(codes.ownerOrgId)));
  if (own.length === 0) return { deleted: 0, retired: 0 };
  const used = await tx
    .selectDistinct({ id: referrals.codeId })
    .from(referrals)
    .where(
      inArray(
        referrals.codeId,
        own.map((c) => c.id),
      ),
    );
  const usedIds = new Set(used.map((u) => u.id));
  const unused = own.filter((c) => !usedIds.has(c.id)).map((c) => c.id);
  if (unused.length > 0) await tx.delete(codes).where(inArray(codes.id, unused));
  let retired = 0;
  for (const row of own.filter((c) => usedIds.has(c.id))) {
    const code = retiredCode(row.id);
    if (row.code === code) continue;
    await tx.update(codes).set({ code }).where(eq(codes.id, row.id));
    retired += 1;
  }
  return { deleted: unused.length, retired };
}

export function growthPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;

  return {
    name: 'core-api.growth',

    export: (userId) => exportOf(db, userId),

    blockers: async () => [],

    erase(userId) {
      return db.transaction(async (tx) => {
        const profile = await tx
          .delete(profiles)
          .where(eq(profiles.userId, userId))
          .returning({ userId: profiles.userId });
        const invited = await tx
          .delete(attributions)
          .where(eq(attributions.userId, userId))
          .returning({ id: attributions.id });
        const code = await eraseCodes(tx, userId);
        const rewarded = await tx
          .select({ at: referrals.updatedAt })
          .from(referrals)
          .where(and(theirs(userId), eq(referrals.status, 'rewarded')));
        return {
          deleted: {
            'style profiles': profile.length,
            'supplier invite attributions': invited.length,
            'referral codes': code.deleted,
          },
          detached: { 'referral codes': code.retired },
          held: holdFor(
            'rewarded referrals',
            HOLD_REASONS.tax,
            rewarded.map((r) => r.at),
            statutoryUntil,
          ),
        };
      });
    },
  };
}
