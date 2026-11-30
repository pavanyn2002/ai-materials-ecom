CREATE TABLE "commerce_offer_signals_daily" (
	"day" date NOT NULL,
	"offer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"product_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"shown" integer DEFAULT 0 NOT NULL,
	"carted" integer DEFAULT 0 NOT NULL,
	"carted_units" integer DEFAULT 0 NOT NULL,
	"stockout_views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "commerce_offer_signals_daily_day_offer_id_pk" PRIMARY KEY("day","offer_id")
);
--> statement-breakpoint
CREATE TABLE "commerce_product_signals_daily" (
	"day" date NOT NULL,
	"product_id" text NOT NULL,
	"listed" integer DEFAULT 0 NOT NULL,
	"searched" integer DEFAULT 0 NOT NULL,
	"viewed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "commerce_product_signals_daily_day_product_id_pk" PRIMARY KEY("day","product_id")
);
--> statement-breakpoint
CREATE TABLE "commerce_stockout_misses" (
	"day" date NOT NULL,
	"offer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"units" integer NOT NULL,
	CONSTRAINT "commerce_stockout_misses_day_offer_id_customer_id_pk" PRIMARY KEY("day","offer_id","customer_id"),
	CONSTRAINT "commerce_stockout_misses_units_ck" CHECK ("commerce_stockout_misses"."units" > 0)
);
--> statement-breakpoint
CREATE INDEX "commerce_offer_signals_seller_idx" ON "commerce_offer_signals_daily" USING btree ("seller_org_id","day");--> statement-breakpoint
CREATE INDEX "commerce_product_signals_product_idx" ON "commerce_product_signals_daily" USING btree ("product_id","day");--> statement-breakpoint
CREATE INDEX "commerce_stockout_misses_seller_idx" ON "commerce_stockout_misses" USING btree ("seller_org_id","day");