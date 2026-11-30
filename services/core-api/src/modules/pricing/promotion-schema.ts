// Promotions and their redemptions (docs/design/promotions.md §2). A promotion's money columns
// (`reserved_paise`, `spent_paise`) move only under its row lock, so its budget is never passed
// (P4); its uses come from redemptions. Codes are kept upper case. A seller-funded promotion
// (seller-promotions.md, R3-06) is a row of the same table with `funder` 'seller' and its seller:
// one code space, one reservation path.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { PromotionFunder, PromotionKind, PromotionStatus } from './promotion-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const pricingPromotions = pgTable(
  'pricing_promotions',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind').$type<PromotionKind>().notNull(),
    code: text('code'),
    benefitKind: text('benefit_kind').$type<'percent' | 'amount' | 'subvention'>().notNull(),
    benefitBps: integer('benefit_bps'),
    benefitPaise: bigint('benefit_paise', { mode: 'bigint' }),
    capPaise: bigint('cap_paise', { mode: 'bigint' }),
    /** No-cost EMI's plan lengths in months (financing.md §2); null for every other kind. */
    emiTenures: integer('emi_tenures').array(),
    minGoodsPaise: bigint('min_goods_paise', { mode: 'bigint' }).notNull(),
    /** {Brand}'s: categories and brands; a seller's: its own offers (empty: all of them). */
    scope: jsonb('scope')
      .$type<{ categories?: string[]; brands?: string[]; offers?: string[] }>()
      .notNull(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    budgetPaise: bigint('budget_paise', { mode: 'bigint' }).notNull(),
    reservedPaise: bigint('reserved_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    spentPaise: bigint('spent_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    perCustomer: integer('per_customer').notNull(),
    totalUses: integer('total_uses'),
    /** Checkouts holding or having used it: moved with its money under the row lock (P4). */
    uses: integer('uses')
      .notNull()
      .default(sql`0`),
    ownerRef: text('owner_ref'),
    /** Who pays the discount (seller-promotions.md S1): {Brand} (U4) or the seller (W6). */
    funder: text('funder').$type<PromotionFunder>().notNull().default('brand'),
    /** The seller whose own discount it is; null for {Brand}'s. */
    sellerOrgId: text('seller_org_id'),
    status: text('status').$type<PromotionStatus>().notNull(),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // A code names one coupon at a time: ended ones free it.
    uniqueIndex('pricing_promotions_code_uq')
      .on(t.code)
      .where(sql`${t.code} is not null and ${t.status} <> 'ended'`),
    index('pricing_promotions_live_idx').on(t.status, t.endsAt),
    index('pricing_promotions_seller_idx').on(t.sellerOrgId, t.status),
    // S1: a seller's promotion is its own coupon or automatic discount, for no one customer.
    check(
      'pricing_promotions_funder_ck',
      sql`${t.funder} in ('brand', 'seller')
        and (${t.funder} = 'seller') = (${t.sellerOrgId} is not null)
        and (${t.funder} = 'brand' or (${t.kind} in ('coupon', 'automatic') and ${t.ownerRef} is null))`,
    ),
    check(
      'pricing_promotions_uses_ck',
      sql`${t.uses} >= 0 and (${t.totalUses} is null or ${t.uses} <= ${t.totalUses})`,
    ),
    check(
      'pricing_promotions_ck',
      sql`(${t.kind} = 'coupon') = (${t.code} is not null)
        and (${t.benefitKind} = 'percent' and ${t.benefitBps} between 1 and 9000 and ${t.benefitPaise} is null
          or ${t.benefitKind} = 'amount' and ${t.benefitPaise} > 0 and ${t.benefitBps} is null and ${t.capPaise} is null
          or ${t.benefitKind} = 'subvention' and ${t.benefitBps} is null and ${t.benefitPaise} is null and ${t.capPaise} is null)
        and (${t.kind} = 'no_cost_emi') = (${t.benefitKind} = 'subvention')
        and (${t.kind} = 'no_cost_emi') = (${t.emiTenures} is not null and cardinality(${t.emiTenures}) between 1 and 12)
        and (${t.capPaise} is null or ${t.capPaise} > 0)
        and ${t.minGoodsPaise} >= 0 and ${t.endsAt} > ${t.startsAt}
        and ${t.budgetPaise} > 0 and ${t.reservedPaise} >= 0 and ${t.spentPaise} >= 0
        and ${t.reservedPaise} + ${t.spentPaise} <= ${t.budgetPaise}
        and ${t.perCustomer} >= 1 and (${t.totalUses} is null or ${t.totalUses} >= 1)`,
    ),
  ],
);

export const REDEMPTION_STATUSES = ['reserved', 'confirmed', 'released'] as const;
export type RedemptionStatus = (typeof REDEMPTION_STATUSES)[number];

export const pricingRedemptions = pgTable(
  'pricing_redemptions',
  {
    id: text('id').primaryKey(),
    promotionId: text('promotion_id')
      .notNull()
      .references(() => pricingPromotions.id),
    customerId: text('customer_id').notNull(),
    checkoutId: text('checkout_id').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }).notNull(),
    /** What came back with refunds (P5); never more than the amount. */
    returnedPaise: bigint('returned_paise', { mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    status: text('status').$type<RedemptionStatus>().notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('pricing_redemptions_checkout_uq').on(t.promotionId, t.checkoutId),
    index('pricing_redemptions_customer_idx').on(t.promotionId, t.customerId),
    index('pricing_redemptions_reserved_idx').on(t.status, t.createdAt),
    check(
      'pricing_redemptions_ck',
      sql`${t.amountPaise} > 0 and ${t.returnedPaise} between 0 and ${t.amountPaise}`,
    ),
  ],
);

export type Promotion = typeof pricingPromotions.$inferSelect;
export type Redemption = typeof pricingRedemptions.$inferSelect;
