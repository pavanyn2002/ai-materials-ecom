// Market-rate guidance tables (docs/design/market-rates.md §2): the bands the nightly refresh
// writes, the settings an admin keeps, and the refresh's state with its lease. No vendor id, no
// contract id and no single contract's rate is stored (K1).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type { MarketRateSettings, WithheldReason } from './market-rate-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** One band per city, work item and unit; replaced whole by each refresh. */
export const pricingMarketRates = pgTable(
  'pricing_market_rates',
  {
    cityKey: text('city_key').notNull(),
    cityName: text('city_name').notNull(),
    workItemId: text('work_item_id').notNull(),
    unit: text('unit').notNull(),
    contracts: integer('contracts').notNull(),
    vendors: integer('vendors').notNull(),
    status: text('status').$type<'shown' | 'withheld'>().notNull(),
    withheldReason: text('withheld_reason').$type<WithheldReason>(),
    p25Paise: bigint('p25_paise', { mode: 'bigint' }),
    p50Paise: bigint('p50_paise', { mode: 'bigint' }),
    p75Paise: bigint('p75_paise', { mode: 'bigint' }),
    refreshedAt: ts('refreshed_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cityKey, t.workItemId, t.unit] }),
    // K1: a shown band has its three rates in order; a withheld one has a reason and no rate.
    check(
      'pricing_market_rates_band_ck',
      sql`(${t.status} = 'shown' and ${t.withheldReason} is null and ${t.p25Paise} is not null and ${t.p50Paise} is not null and ${t.p75Paise} is not null and 0 <= ${t.p25Paise} and ${t.p25Paise} <= ${t.p50Paise} and ${t.p50Paise} <= ${t.p75Paise}) or (${t.status} = 'withheld' and ${t.withheldReason} in ('too_few_contracts', 'too_few_vendors', 'vendor_dominates') and ${t.p25Paise} is null and ${t.p50Paise} is null and ${t.p75Paise} is null)`,
    ),
    check(
      'pricing_market_rates_counts_ck',
      sql`${t.contracts} >= 1 and ${t.vendors} between 1 and ${t.contracts}`,
    ),
  ],
);

/**
 * The settings (§2): one row, `default`; absent means the defaults.
 * Read by nothing since R2-74 folded it into the settings register (configuration.md §2; migration 0099
 * copied its values). Writable this release for the previous one (ADR-0019), whose saves 0101's
 * trigger copies onto the register; read-only from the next release, then dropped.
 */
export const pricingMarketRateSettings = pgTable(
  'pricing_market_rate_settings',
  {
    id: text('id').primaryKey(),
    minContracts: integer('min_contracts').notNull(),
    minVendors: integer('min_vendors').notNull(),
    maxVendorShareBps: integer('max_vendor_share_bps').notNull(),
    lookbackDays: integer('lookback_days').notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    check('pricing_market_rate_settings_id_ck', sql`${t.id} = 'default'`),
    // K2, K3: the privacy floor holds whatever an admin sets.
    check(
      'pricing_market_rate_settings_bounds_ck',
      sql`${t.minContracts} between 10 and 1000 and ${t.minVendors} between 3 and 100 and ${t.minVendors} <= ${t.minContracts} and ${t.maxVendorShareBps} between 1000 and 5000 and ${t.lookbackDays} between 30 and 1825`,
    ),
  ],
);

/**
 * The refresh's state (§3): one row, `default`. `lease_until` is the lease a runner holds while it
 * computes, so two instances never refresh at once; `refreshed_on` is the IST day of the last
 * refresh, so the nightly one runs once a day.
 */
export const pricingMarketRateRuns = pgTable(
  'pricing_market_rate_runs',
  {
    id: text('id').primaryKey(),
    leaseUntil: ts('lease_until'),
    refreshedOn: text('refreshed_on'),
    refreshedAt: ts('refreshed_at'),
    trigger: text('trigger').$type<'nightly' | 'manual'>(),
    /** The staff member who asked for a manual refresh. */
    refreshedBy: text('refreshed_by'),
    contracts: integer('contracts').notNull().default(0),
    bandsShown: integer('bands_shown').notNull().default(0),
    bandsWithheld: integer('bands_withheld').notNull().default(0),
    /** The settings the last refresh applied. */
    settings: jsonb('settings').$type<MarketRateSettings>(),
  },
  (t) => [
    check('pricing_market_rate_runs_id_ck', sql`${t.id} = 'default'`),
    check(
      'pricing_market_rate_runs_trigger_ck',
      sql`${t.trigger} is null or ${t.trigger} in ('nightly', 'manual')`,
    ),
  ],
);

export type MarketRateRow = typeof pricingMarketRates.$inferSelect;
export type MarketRateRun = typeof pricingMarketRateRuns.$inferSelect;
