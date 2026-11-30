// Pricing's part in a person's data rights (docs/design/data-rights.md §6; promotions.md §2,
// growth.md G4, templates.md §4).
// Export: the discounts their checkouts took (redemptions), the reward coupons only they may use
// (`owner_ref`), and their own rate cards in a business (`member` cards, owned by
// `org_…:usr_…`) with the cards' rates.
// Erasure:
// - redemptions: hold (tax). Each is a discount on an invoice and the promotion's spent and
//   reserved money come from them (P4); amounts never change;
// - reward coupons not yet used or held by a checkout: ended, as Ops may end one, so nobody can
//   use them and an unused points coupon gives its points back to the trade account (G4): detach.
//   Used ones stay as they are; their redemptions are held;
// - their member rate cards: archived and the name they gave replaced with "[erased]"; the rates
//   stay, unchanged and append-only (T5), since a quote may cite them: detach.
// Blocks nothing: a checkout holding a coupon is Commerce's open business.
import {
  ERASED_TEXT,
  HOLD_REASONS,
  holdFor,
  safeRows,
  statutoryUntil,
  type PersonalRecords,
} from '@platform/contracts/data-rights';
import type { Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { PersonalDataPart } from '../privacy';
import {
  pricingPromotions as promotions,
  pricingRedemptions as redemptions,
} from './promotion-schema';
import { pricingRateCards as cards, pricingRates as rates } from './schema';

/** Their own cards: a member card's owner is `<org id>:<user id>`. */
const ownCards = (userId: string) =>
  and(eq(cards.ownerKind, 'member'), sql`split_part(${cards.ownerId}, ':', 2) = ${userId}`);

async function exportOf(db: Db, userId: string): Promise<PersonalRecords> {
  const [taken, coupons, myCards] = await Promise.all([
    db
      .select()
      .from(redemptions)
      .where(eq(redemptions.customerId, userId))
      .orderBy(asc(redemptions.createdAt)),
    db
      .select({
        id: promotions.id,
        name: promotions.name,
        code: promotions.code,
        benefitPaise: promotions.benefitPaise,
        minGoodsPaise: promotions.minGoodsPaise,
        startsAt: promotions.startsAt,
        endsAt: promotions.endsAt,
        uses: promotions.uses,
        status: promotions.status,
        createdAt: promotions.createdAt,
      })
      .from(promotions)
      .where(eq(promotions.ownerRef, userId))
      .orderBy(asc(promotions.createdAt)),
    db.select().from(cards).where(ownCards(userId)).orderBy(asc(cards.createdAt)),
  ]);
  const cardRates =
    myCards.length === 0
      ? []
      : await db
          .select()
          .from(rates)
          .where(
            inArray(
              rates.cardId,
              myCards.map((c) => c.id),
            ),
          )
          .orderBy(asc(rates.effectiveFrom));
  return {
    redemptions: safeRows(taken),
    reward_coupons: safeRows(coupons),
    rate_cards: safeRows(myCards),
    rate_card_rates: safeRows(cardRates),
  };
}

/** Ends their reward coupons nobody has used or holds; returns how many. */
async function endCoupons(tx: Tx, userId: string, at: Date): Promise<number> {
  const ended = await tx
    .update(promotions)
    .set({ status: 'ended', version: sql`${promotions.version} + 1`, updatedAt: at })
    .where(
      and(
        eq(promotions.ownerRef, userId),
        inArray(promotions.status, ['draft', 'active', 'paused']),
        eq(promotions.uses, 0),
      ),
    )
    .returning({ id: promotions.id });
  return ended.length;
}

/** Archives their member cards and replaces the names they gave; returns how many changed. */
async function archiveCards(tx: Tx, userId: string, at: Date): Promise<number> {
  const archived = await tx
    .update(cards)
    .set({ status: 'archived', name: ERASED_TEXT, updatedAt: at })
    .where(and(ownCards(userId), or(ne(cards.status, 'archived'), ne(cards.name, ERASED_TEXT))))
    .returning({ id: cards.id });
  return archived.length;
}

export function pricingPersonalData(deps: { db: Db; clock: Clock }): PersonalDataPart {
  const { db } = deps;

  return {
    name: 'core-api.pricing',

    export: (userId) => exportOf(db, userId),

    blockers: async () => [],

    erase(userId, { at }) {
      return db.transaction(async (tx) => {
        const coupons = await endCoupons(tx, userId, at);
        const archived = await archiveCards(tx, userId, at);
        const taken = await tx
          .select({ at: redemptions.createdAt })
          .from(redemptions)
          .where(eq(redemptions.customerId, userId));
        return {
          deleted: {},
          detached: { 'reward coupons': coupons, 'rate cards': archived },
          held: holdFor(
            'promotion redemptions',
            HOLD_REASONS.tax,
            taken.map((r) => r.at),
            statutoryUntil,
          ),
        };
      });
    },
  };
}
