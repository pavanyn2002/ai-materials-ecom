// Sponsored placement's tables (docs/design/sponsored-placement.md §2). A campaign's day row holds
// its spend under a CHECK and moves only under its row lock (A7); clicks are written once with
// their outcome, one per impression, and counted ones are unique per shopper's visit (A6); only
// Ops' void of a campaign's day turns its counted ones `void` (§5).
// Statements are the month's counted clicks per seller (A8). No personal data: keyed hashes only.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { BidKind, CampaignStatus, ClickOutcome, Placement } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

export const adsCampaigns = pgTable(
  'ads_campaigns',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    name: text('name').notNull(),
    status: text('status').$type<CampaignStatus>().notNull(),
    /** The seller's own offers it advertises, and their products (resolved when saved). */
    offerIds: text('offer_ids').array().notNull(),
    productIds: text('product_ids').array().notNull(),
    dailyBudgetPaise: paise('daily_budget_paise').notNull(),
    /** IST days, `YYYY-MM-DD`; no end runs until ended. */
    startsOn: text('starts_on').notNull(),
    endsOn: text('ends_on'),
    /** Ops' note on its last review, which the seller sees. */
    reviewNote: text('review_note'),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    suspendedReason: text('suspended_reason'),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    index('ads_campaigns_seller_idx').on(t.sellerOrgId, t.status),
    index('ads_campaigns_status_idx').on(t.status),
    check(
      'ads_campaigns_ck',
      sql`${t.status} in ('draft', 'review', 'active', 'paused', 'suspended', 'ended')
        and char_length(${t.name}) between 3 and 80
        and ${t.dailyBudgetPaise} between 100 and 100000000
        and cardinality(${t.offerIds}) between 1 and 100
        and cardinality(${t.productIds}) between 1 and 100
        and (${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn})`,
    ),
  ],
);

export const adsBids = pgTable(
  'ads_bids',
  {
    id: text('id').primaryKey(),
    campaignId: text('campaign_id').notNull(),
    kind: text('kind').$type<BidKind>().notNull(),
    /** A keyword in its normal form, or a category id. */
    target: text('target').notNull(),
    bidPaise: paise('bid_paise').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ads_bids_target_uq').on(t.campaignId, t.kind, t.target),
    check(
      'ads_bids_ck',
      sql`${t.kind} in ('keyword', 'category') and ${t.bidPaise} between 1 and 100000`,
    ),
  ],
);

/** A campaign's spend on one IST day: never past the day's budget (A7). */
export const adsCampaignDays = pgTable(
  'ads_campaign_days',
  {
    campaignId: text('campaign_id').notNull(),
    day: text('day').notNull(),
    budgetPaise: paise('budget_paise').notNull(),
    spentPaise: paise('spent_paise').notNull(),
    clicks: integer('clicks').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.day] }),
    check(
      'ads_campaign_days_ck',
      sql`${t.spentPaise} >= 0 and ${t.spentPaise} <= ${t.budgetPaise} and ${t.clicks} >= 0`,
    ),
  ],
);

export const adsClicks = pgTable(
  'ads_clicks',
  {
    id: text('id').primaryKey(),
    /** The token's random id: one impression Search served. */
    impressionId: text('impression_id').notNull(),
    campaignId: text('campaign_id').notNull(),
    bidId: text('bid_id').notNull(),
    sellerOrgId: text('seller_org_id').notNull(),
    productId: text('product_id').notNull(),
    placement: text('placement').$type<Placement>().notNull(),
    day: text('day').notNull(),
    outcome: text('outcome').$type<ClickOutcome>().notNull(),
    /** What was charged: the auction's price when counted, else 0. */
    pricePaise: paise('price_paise').notNull(),
    /** The price the auction set, as the token carried it. */
    auctionPaise: paise('auction_paise').notNull(),
    /** Keyed hashes of the shopper with the ad and day, and with the day alone (A6). */
    visitKey: text('visit_key').notNull(),
    visitorDayKey: text('visitor_day_key').notNull(),
    /**
     * A keyed hash of the shopper's network (an IPv4 /24, an IPv6 /48) with the day: a campaign's
     * charged clicks (counted or voided) from one are capped (D-R3-05-19). Null on clicks before
     * migration 0130.
     */
    networkKey: text('network_key'),
    impressionAt: ts('impression_at').notNull(),
    clickedAt: ts('clicked_at').notNull(),
  },
  (t) => [
    // One row per impression: its first click decides, and a replay writes nothing (A6).
    uniqueIndex('ads_clicks_impression_uq').on(t.impressionId),
    uniqueIndex('ads_clicks_visit_uq')
      .on(t.visitKey)
      .where(sql`${t.outcome} = 'counted'`),
    index('ads_clicks_seller_day_idx')
      .on(t.sellerOrgId, t.day)
      .where(sql`${t.outcome} = 'counted'`),
    index('ads_clicks_visitor_idx').on(t.visitorDayKey),
    index('ads_clicks_campaign_day_idx').on(t.campaignId, t.day),
    // The per-network cap counts charged clicks, a voided one included (D-R3-05-19, -21).
    index('ads_clicks_network_idx')
      .on(t.campaignId, t.networkKey)
      .where(sql`${t.outcome} in ('counted', 'void')`),
    // A voided click keeps the price it was charged, for the record of what Ops gave back.
    check(
      'ads_clicks_ck',
      sql`${t.outcome} in ('counted', 'duplicate', 'bot', 'budget', 'inactive', 'stale', 'limit', 'network_limit', 'void')
        and ${t.placement} in ('search', 'category', 'collection')
        and (${t.outcome} in ('counted', 'void')) = (${t.pricePaise} > 0)
        and ${t.pricePaise} >= 0 and ${t.auctionPaise} > 0`,
    ),
  ],
);

export type StatementStatus = 'pending' | 'issued';

/** A seller's month of counted clicks, invoiced by Payments (A8). */
export const adsStatements = pgTable(
  'ads_statements',
  {
    id: text('id').primaryKey(),
    sellerOrgId: text('seller_org_id').notNull(),
    month: text('month').notNull(),
    clicks: integer('clicks').notNull(),
    taxablePaise: paise('taxable_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    totalPaise: paise('total_paise').notNull(),
    /** Per campaign: its id, name, clicks and taxable value in paise as text. */
    lines: jsonb('lines')
      .$type<{ campaignId: string; name: string; clicks: number; taxablePaise: string }[]>()
      .notNull(),
    status: text('status').$type<StatementStatus>().notNull(),
    invoiceId: text('invoice_id'),
    invoiceNumber: text('invoice_number'),
    issuedAt: ts('issued_at'),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ads_statements_month_uq').on(t.sellerOrgId, t.month),
    check(
      'ads_statements_ck',
      sql`${t.status} in ('pending', 'issued') and ${t.taxablePaise} > 0 and ${t.clicks} > 0
        and ${t.totalPaise} = ${t.taxablePaise} + ${t.gstPaise}
        and (${t.status} = 'issued') = (${t.invoiceId} is not null)`,
    ),
  ],
);

export type AdCampaign = typeof adsCampaigns.$inferSelect;
export type AdBid = typeof adsBids.$inferSelect;
export type AdClick = typeof adsClicks.$inferSelect;
export type AdStatement = typeof adsStatements.$inferSelect;
