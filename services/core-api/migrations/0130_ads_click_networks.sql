-- Sponsored placement (sponsored-placement.md §2, §5; security review ADS-1): each click's keyed
-- hash of the shopper's network (an IPv4 /24, an IPv6 /48) and the index the per-campaign, per-day
-- network cap counts by (its charged clicks: counted, or voided since); the outcomes
-- `network_limit` (past that cap) and `void` (a counted click Ops voided with its day, which keeps
-- the price it was charged). The new check only widens the old one, so every row already there
-- passes it.
ALTER TABLE "ads_clicks" DROP CONSTRAINT "ads_clicks_ck";--> statement-breakpoint
ALTER TABLE "ads_clicks" ADD COLUMN "network_key" text;--> statement-breakpoint
CREATE INDEX "ads_clicks_network_idx" ON "ads_clicks" USING btree ("campaign_id","network_key") WHERE "ads_clicks"."outcome" in ('counted', 'void');--> statement-breakpoint
ALTER TABLE "ads_clicks" ADD CONSTRAINT "ads_clicks_ck" CHECK ("ads_clicks"."outcome" in ('counted', 'duplicate', 'bot', 'budget', 'inactive', 'stale', 'limit', 'network_limit', 'void')
        and "ads_clicks"."placement" in ('search', 'category', 'collection')
        and ("ads_clicks"."outcome" in ('counted', 'void')) = ("ads_clicks"."price_paise" > 0)
        and "ads_clicks"."price_paise" >= 0 and "ads_clicks"."auction_paise" >= 200);
