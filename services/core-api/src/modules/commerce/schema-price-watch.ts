// Price watch and the price-variation term (docs/design/price-watch.md §2; TP-07): a person's
// watches of a variant's price in a city and the alerts the weekly sweep writes (W2, W3); a
// contracted project's optional variation term, proposed by its vendor and agreed by its customer
// (V1). No personal data beyond the ids of who acted. Migration 0222.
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

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const commercePriceWatches = pgTable(
  'commerce_price_watches',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    variantId: text('variant_id').notNull(),
    city: text('city').notNull(),
    thresholdBps: integer('threshold_bps').notNull(),
    /** The index the next alert is measured from; null until a point is shown. */
    baselinePaise: paise('baseline_paise'),
    baselineWeek: text('baseline_week'),
    /** A BOQ row's reference or the person's own words. */
    label: text('label'),
    status: text('status').$type<'active' | 'stopped'>().notNull(),
    createdAt: ts('created_at').notNull(),
    stoppedAt: ts('stopped_at'),
    checkedAt: ts('checked_at'),
  },
  (t) => [
    uniqueIndex('commerce_price_watches_live_uq')
      .on(t.userId, t.variantId, t.city)
      .where(sql`${t.status} = 'active'`),
    index('commerce_price_watches_sweep_idx').on(t.status, t.checkedAt),
    check(
      'commerce_price_watches_ck',
      sql`${t.status} in ('active', 'stopped') and ${t.thresholdBps} between 100 and 5000
        and (${t.baselinePaise} is null) = (${t.baselineWeek} is null)
        and (${t.label} is null or char_length(${t.label}) between 1 and 120)
        and ((${t.status} = 'stopped') = (${t.stoppedAt} is not null))`,
    ),
  ],
);
export type PriceWatch = typeof commercePriceWatches.$inferSelect;

export const commercePriceAlerts = pgTable(
  'commerce_price_alerts',
  {
    id: text('id').primaryKey(),
    watchId: text('watch_id')
      .notNull()
      .references(() => commercePriceWatches.id),
    userId: text('user_id').notNull(),
    /** `YYYY-Www`: the week of the point that moved. */
    week: text('week').notNull(),
    fromPaise: paise('from_paise').notNull(),
    toPaise: paise('to_paise').notNull(),
    changeBps: integer('change_bps').notNull(),
    createdAt: ts('created_at').notNull(),
    readAt: ts('read_at'),
  },
  (t) => [
    // W3: one alert per watch and week.
    uniqueIndex('commerce_price_alerts_week_uq').on(t.watchId, t.week),
    index('commerce_price_alerts_user_idx').on(t.userId, t.createdAt),
  ],
);
export type PriceAlert = typeof commercePriceAlerts.$inferSelect;

/** A term's line as stored: the base price as a string of paise (jsonb has no bigint). */
export interface TermLineRow {
  label: string;
  variantId: string;
  quantity: number;
  unit: string;
  basePaise: string;
}

export const commercePriceTerms = pgTable(
  'commerce_price_terms',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    vendorOrgId: text('vendor_org_id').notNull(),
    lines: jsonb('lines').$type<TermLineRow[]>().notNull(),
    bandBps: integer('band_bps').notNull(),
    status: text('status')
      .$type<'proposed' | 'agreed' | 'declined' | 'withdrawn' | 'replaced'>()
      .notNull(),
    proposedBy: text('proposed_by').notNull(),
    proposedAt: ts('proposed_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: ts('decided_at'),
  },
  (t) => [
    uniqueIndex('commerce_price_terms_proposed_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'proposed'`),
    uniqueIndex('commerce_price_terms_agreed_uq')
      .on(t.projectId)
      .where(sql`${t.status} = 'agreed'`),
    check(
      'commerce_price_terms_ck',
      sql`${t.status} in ('proposed', 'agreed', 'declined', 'withdrawn', 'replaced')
        and ${t.bandBps} between 0 and 2000 and jsonb_typeof(${t.lines}) = 'array'
        and ((${t.status} = 'proposed') = (${t.decidedAt} is null))`,
    ),
  ],
);
export type PriceTerm = typeof commercePriceTerms.$inferSelect;
