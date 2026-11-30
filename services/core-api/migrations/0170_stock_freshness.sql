-- Stock freshness, ordered stock writes, connector runs and reasoned adjustments
-- (docs/design/offers.md §3.1; plan TD-08a). Written by hand, as drizzle-kit would write
-- it; its snapshot follows 0169's.
--
-- commerce_price_items gains the offer's stock clock: stock_observed_at, stock_source and
-- stock_synced_at (when on hand was last counted, by the seller by hand, its file, its API or its
-- Tally, and when that count reached us), and stock_moved_at (when a movement recorded here last
-- changed on hand). A count observed before either time is recorded and not applied. Only a count
-- sets the first three, so a sale or a price edit never makes stock look fresher. Existing offers
-- start with no clock: nothing is known of when their counts were taken, so the first count of any
-- source applies, as before.
--
-- commerce_stock_movements gains the kinds received, damaged and counted (each with its reason and
-- actor), the sources api and tally, and observed_at, superseded_at and proposed_on_hand: a stale
-- count is a movement of nothing that names the count it carried, when it was seen and the newer
-- time it lost to. The table stays append-only (0046's trigger).
--
-- commerce_stock_syncs: per seller and connector (api, tally, file, pos), the last clean run, the
-- last failed run with its code, and the failed runs since the last clean one.
--
-- sellerapi_tally_imports gains observed_at, when the stock summary was taken; imports already
-- previewed take their upload time.
--
-- The freshness settings (commerce.stock.fresh_hours.*) take their registry defaults, so no row is
-- seeded for them.
--
-- The movement log is the largest of these tables: its three checks are added NOT VALID (no full
-- scan under the ALTER's lock) and then validated, which reads the rows while writes go on.
CREATE TABLE "commerce_stock_syncs" (
	"seller_org_id" text NOT NULL,
	"connector" text NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"last_failure_code" text,
	"failures" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_stock_syncs_seller_org_id_connector_pk" PRIMARY KEY("seller_org_id","connector"),
	CONSTRAINT "commerce_stock_syncs_ck" CHECK ("commerce_stock_syncs"."connector" in ('api', 'tally', 'file', 'pos') and "commerce_stock_syncs"."failures" >= 0 and ("commerce_stock_syncs"."last_failure_at" is null) = ("commerce_stock_syncs"."last_failure_code" is null) and ("commerce_stock_syncs"."last_failure_code" is null or "commerce_stock_syncs"."last_failure_code" ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$') and ("commerce_stock_syncs"."last_success_at" is not null or "commerce_stock_syncs"."last_failure_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" DROP CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_source" text;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_moved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD COLUMN "observed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD COLUMN "proposed_on_hand" integer;--> statement-breakpoint
ALTER TABLE "sellerapi_tally_imports" ADD COLUMN "observed_at" timestamp with time zone;--> statement-breakpoint
UPDATE "sellerapi_tally_imports" SET "observed_at" = "created_at";--> statement-breakpoint
ALTER TABLE "sellerapi_tally_imports" ALTER COLUMN "observed_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD CONSTRAINT "commerce_price_items_stock_clock_ck" CHECK (("commerce_price_items"."stock_source" is null or "commerce_price_items"."stock_source" in ('manual', 'file', 'api', 'tally')) and ("commerce_price_items"."stock_observed_at" is null) = ("commerce_price_items"."stock_source" is null) and ("commerce_price_items"."stock_observed_at" is null) = ("commerce_price_items"."stock_synced_at" is null) and ("commerce_price_items"."stock_tracked" or ("commerce_price_items"."stock_observed_at" is null and "commerce_price_items"."stock_moved_at" is null)));--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_ck" CHECK ("commerce_stock_movements"."kind" in ('set', 'reserved', 'released', 'sold', 'restocked', 'received', 'damaged', 'counted') and "commerce_stock_movements"."source" in ('sync', 'edit', 'checkout', 'expiry', 'cancellation', 'pos', 'pos_return', 'api', 'tally') and "commerce_stock_movements"."on_hand_after" >= 0 and "commerce_stock_movements"."reserved_after" >= 0 and ("commerce_stock_movements"."source" not in ('pos', 'pos_return') or "commerce_stock_movements"."ref" is not null)) NOT VALID;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_reason_ck" CHECK (("commerce_stock_movements"."kind" not in ('received', 'damaged', 'counted') or ("commerce_stock_movements"."reason" is not null and "commerce_stock_movements"."actor_id" is not null)) and ("commerce_stock_movements"."reason" is null or char_length("commerce_stock_movements"."reason") between 3 and 500)) NOT VALID;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_superseded_ck" CHECK (("commerce_stock_movements"."superseded_at" is null) = ("commerce_stock_movements"."proposed_on_hand" is null) and ("commerce_stock_movements"."superseded_at" is null or ("commerce_stock_movements"."kind" in ('set', 'counted') and "commerce_stock_movements"."on_hand_delta" = 0 and "commerce_stock_movements"."reserved_delta" = 0 and "commerce_stock_movements"."proposed_on_hand" >= 0 and "commerce_stock_movements"."observed_at" is not null and "commerce_stock_movements"."observed_at" < "commerce_stock_movements"."superseded_at"))) NOT VALID;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" VALIDATE CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" VALIDATE CONSTRAINT "commerce_stock_movements_reason_ck";--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" VALIDATE CONSTRAINT "commerce_stock_movements_superseded_ck";
