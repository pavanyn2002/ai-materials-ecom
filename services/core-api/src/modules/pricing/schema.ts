// Pricing configuration (docs/design/pricing.md §2). Append-only and effective-dated (I4): a row
// is never updated; a later row for the same key supersedes it from its effective_from.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type RuleKind = 'commission' | 'platform_fee';

export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<RuleKind>().notNull(),
    /** `default`, `category:<id>`, `service:<code>` or `party:<org id>`; most specific wins. */
    scope: text('scope').notNull(),
    rateBps: integer('rate_bps'),
    amountPaise: bigint('amount_paise', { mode: 'bigint' }),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('pricing_rules_key_uq').on(t.kind, t.scope, t.effectiveFrom)],
);

/** GST rate per HSN (goods) or SAC (services) code. */
export const taxRates = pgTable(
  'tax_rates',
  {
    code: text('code').notNull(),
    rateBps: integer('rate_bps').notNull(),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.code, t.effectiveFrom] })],
);

/**
 * A levy's rate per HSN (goods) or SAC (services) code (docs/design/adaptability.md §4.2; R3-15),
 * for the levies `tax.levies.list` lists besides GST, whose rates stay in `tax_rates`. Append-only by
 * trigger, looked up 8 → 6 → 4 digits like `tax_rates`. `rate_bps` runs to 1,000,000 (cess above
 * 100% existed); a specific part is paise per unit of one UQC, so a code may have one row per UQC
 * and one without a specific part (`uqc` null). Each rate is cited. Unique per levy, code, UQC and
 * start.
 */
export const taxLevyRates = pgTable(
  'tax_levy_rates',
  {
    id: text('id').primaryKey(),
    levyCode: text('levy_code').notNull(),
    code: text('code').notNull(),
    rateBps: integer('rate_bps').notNull(),
    specificPaise: bigint('specific_paise', { mode: 'bigint' }),
    uqc: text('uqc'),
    effectiveFrom: ts('effective_from').notNull(),
    /** The notification or CA advice the rate comes from (1 to 500 characters). */
    citation: text('citation').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    unique('tax_levy_rates_key_uq')
      .on(t.levyCode, t.code, t.uqc, t.effectiveFrom)
      .nullsNotDistinct(),
    check(
      'tax_levy_rates_ck',
      sql`${t.levyCode} ~ '^[A-Z][A-Z0-9_]{1,39}$' and ${t.levyCode} <> 'GST' and ${t.code} ~ '^[0-9]{4,8}$' and ${t.rateBps} between 0 and 1000000 and (${t.specificPaise} is null or ${t.specificPaise} between 0 and 100000000000) and (${t.specificPaise} is null) = (${t.uqc} is null) and (${t.uqc} is null or ${t.uqc} ~ '^[A-Z]{3}$') and char_length(${t.citation}) between 1 and 500`,
    ),
  ],
);

/** Trade-tier discounts, seller-funded (design §9 Q1). */
export const tradeTiers = pgTable(
  'trade_tiers',
  {
    tier: text('tier').notNull(),
    /** `default` or `category:<id>`. */
    scope: text('scope').notNull(),
    discountBps: integer('discount_bps').notNull(),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tier, t.scope, t.effectiveFrom] })],
);

/**
 * Tiers by volume (docs/design/trade-extras.md E5): a 90-day spend that earns a tier; the rule in
 * force per tier is its latest `effective_from` at or before now. Append-only like the rest.
 */
export const tradeVolumeRules = pgTable(
  'pricing_trade_volume_rules',
  {
    tier: text('tier').notNull(),
    minSpendPaise: bigint('min_spend_paise', { mode: 'bigint' }).notNull(),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tier, t.effectiveFrom] }),
    check('pricing_trade_volume_rules_ck', sql`${t.minSpendPaise} > 0`),
  ],
);

/**
 * Rate cards (docs/design/templates.md §4): the default rate per work item a quote starts from,
 * owned by the platform, an organisation or a person, for one city or all.
 */
export const pricingRateCards = pgTable('pricing_rate_cards', {
  id: text('id').primaryKey(),
  ownerKind: text('owner_kind').$type<'platform' | 'org' | 'member'>().notNull(),
  /** Empty for the platform; `org_…:usr_…` for a member's own card in that organisation. */
  ownerId: text('owner_id').notNull(),
  name: text('name').notNull(),
  /** Null: every city. */
  city: text('city'),
  status: text('status').$type<'active' | 'archived'>().notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

/** A card's rate for a work item from a time on; append-only like the rest of Pricing (T5). */
export const pricingRates = pgTable(
  'pricing_rates',
  {
    id: text('id').primaryKey(),
    cardId: text('card_id')
      .notNull()
      .references(() => pricingRateCards.id),
    workItemId: text('work_item_id').notNull(),
    ratePaise: bigint('rate_paise', { mode: 'bigint' }).notNull(),
    effectiveFrom: ts('effective_from').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [uniqueIndex('pricing_rates_key_uq').on(t.cardId, t.workItemId, t.effectiveFrom)],
);
