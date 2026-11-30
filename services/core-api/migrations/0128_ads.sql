CREATE TABLE "ads_bids" (
	"id" text PRIMARY KEY NOT NULL,
	"campaign_id" text NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"bid_paise" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ads_bids_ck" CHECK ("ads_bids"."kind" in ('keyword', 'category') and "ads_bids"."bid_paise" between 200 and 100000)
);
--> statement-breakpoint
CREATE TABLE "ads_campaign_days" (
	"campaign_id" text NOT NULL,
	"day" text NOT NULL,
	"budget_paise" bigint NOT NULL,
	"spent_paise" bigint NOT NULL,
	"clicks" integer NOT NULL,
	CONSTRAINT "ads_campaign_days_campaign_id_day_pk" PRIMARY KEY("campaign_id","day"),
	CONSTRAINT "ads_campaign_days_ck" CHECK ("ads_campaign_days"."spent_paise" >= 0 and "ads_campaign_days"."spent_paise" <= "ads_campaign_days"."budget_paise" and "ads_campaign_days"."clicks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ads_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"offer_ids" text[] NOT NULL,
	"product_ids" text[] NOT NULL,
	"daily_budget_paise" bigint NOT NULL,
	"starts_on" text NOT NULL,
	"ends_on" text,
	"review_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"suspended_reason" text,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ads_campaigns_ck" CHECK ("ads_campaigns"."status" in ('draft', 'review', 'active', 'paused', 'suspended', 'ended')
        and char_length("ads_campaigns"."name") between 3 and 80
        and "ads_campaigns"."daily_budget_paise" between 200 and 10000000
        and cardinality("ads_campaigns"."offer_ids") between 1 and 20
        and cardinality("ads_campaigns"."product_ids") between 1 and 20
        and ("ads_campaigns"."ends_on" is null or "ads_campaigns"."ends_on" >= "ads_campaigns"."starts_on"))
);
--> statement-breakpoint
CREATE TABLE "ads_clicks" (
	"id" text PRIMARY KEY NOT NULL,
	"impression_id" text NOT NULL,
	"campaign_id" text NOT NULL,
	"bid_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"product_id" text NOT NULL,
	"placement" text NOT NULL,
	"day" text NOT NULL,
	"outcome" text NOT NULL,
	"price_paise" bigint NOT NULL,
	"auction_paise" bigint NOT NULL,
	"visit_key" text NOT NULL,
	"visitor_day_key" text NOT NULL,
	"impression_at" timestamp with time zone NOT NULL,
	"clicked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ads_clicks_ck" CHECK ("ads_clicks"."outcome" in ('counted', 'duplicate', 'bot', 'budget', 'inactive', 'stale', 'limit')
        and "ads_clicks"."placement" in ('search', 'category', 'collection')
        and ("ads_clicks"."outcome" = 'counted') = ("ads_clicks"."price_paise" > 0)
        and "ads_clicks"."price_paise" >= 0 and "ads_clicks"."auction_paise" >= 200)
);
--> statement-breakpoint
CREATE TABLE "ads_statements" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"month" text NOT NULL,
	"clicks" integer NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"status" text NOT NULL,
	"invoice_id" text,
	"invoice_number" text,
	"issued_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ads_statements_ck" CHECK ("ads_statements"."status" in ('pending', 'issued') and "ads_statements"."taxable_paise" > 0 and "ads_statements"."clicks" > 0
        and "ads_statements"."total_paise" = "ads_statements"."taxable_paise" + "ads_statements"."gst_paise"
        and ("ads_statements"."status" = 'issued') = ("ads_statements"."invoice_id" is not null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ads_bids_target_uq" ON "ads_bids" USING btree ("campaign_id","kind","target");
--> statement-breakpoint
CREATE INDEX "ads_campaigns_seller_idx" ON "ads_campaigns" USING btree ("seller_org_id","status");
--> statement-breakpoint
CREATE INDEX "ads_campaigns_status_idx" ON "ads_campaigns" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "ads_clicks_impression_uq" ON "ads_clicks" USING btree ("impression_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "ads_clicks_visit_uq" ON "ads_clicks" USING btree ("visit_key") WHERE "ads_clicks"."outcome" = 'counted';
--> statement-breakpoint
CREATE INDEX "ads_clicks_seller_day_idx" ON "ads_clicks" USING btree ("seller_org_id","day") WHERE "ads_clicks"."outcome" = 'counted';
--> statement-breakpoint
CREATE INDEX "ads_clicks_visitor_idx" ON "ads_clicks" USING btree ("visitor_day_key");
--> statement-breakpoint
CREATE INDEX "ads_clicks_campaign_day_idx" ON "ads_clicks" USING btree ("campaign_id","day");
--> statement-breakpoint
CREATE UNIQUE INDEX "ads_statements_month_uq" ON "ads_statements" USING btree ("seller_org_id","month");
