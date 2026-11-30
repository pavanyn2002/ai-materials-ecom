-- A business's site stock (docs/design/site-inventory.md; plan TD-26). Written by hand, as
-- drizzle-kit would write it.
--
-- commerce_site_stock: what a site holds of a variant, unit and lot, and where the rest went (S1,
-- S2); every bucket but the counts' net at or above 0.
-- commerce_site_stock_movements: each movement from one bucket to another; kept as written (a
-- trigger), a key once per business, a movement reversed once (S2, S8, S9).
-- commerce_site_stock_transfers: goods sent between the business's own sites (S10).
-- commerce_site_custodians: who an owner named to keep a site (S11).
CREATE TABLE "commerce_site_stock" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"context_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"unit" text NOT NULL,
	"lot" text NOT NULL,
	"name" text NOT NULL,
	"available" integer DEFAULT 0 NOT NULL,
	"issued" integer DEFAULT 0 NOT NULL,
	"in_transit" integer DEFAULT 0 NOT NULL,
	"consumed" integer DEFAULT 0 NOT NULL,
	"wasted" integer DEFAULT 0 NOT NULL,
	"returned" integer DEFAULT 0 NOT NULL,
	"lost" integer DEFAULT 0 NOT NULL,
	"received" integer DEFAULT 0 NOT NULL,
	"adjusted" integer DEFAULT 0 NOT NULL,
	"transferred_in" integer DEFAULT 0 NOT NULL,
	"transferred_out" integer DEFAULT 0 NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_site_stock_ck" CHECK ("commerce_site_stock"."available" >= 0 and "commerce_site_stock"."issued" >= 0 and "commerce_site_stock"."in_transit" >= 0 and "commerce_site_stock"."consumed" >= 0 and "commerce_site_stock"."wasted" >= 0 and "commerce_site_stock"."returned" >= 0 and "commerce_site_stock"."lost" >= 0 and "commerce_site_stock"."received" >= 0 and "commerce_site_stock"."transferred_in" >= 0 and "commerce_site_stock"."transferred_out" >= 0 and char_length("commerce_site_stock"."lot") <= 60 and char_length("commerce_site_stock"."name") between 1 and 300 and "commerce_site_stock"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_site_stock_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"context_id" text NOT NULL,
	"balance_id" text NOT NULL,
	"kind" text NOT NULL,
	"from_bucket" text NOT NULL,
	"to_bucket" text NOT NULL,
	"quantity" integer NOT NULL,
	"order_id" text,
	"line_no" integer,
	"issue_id" text,
	"transfer_id" text,
	"return_id" text,
	"reverses_id" text,
	"crew" text,
	"work_package" text,
	"reason" text,
	"note" text,
	"expected" integer,
	"counted" integer,
	"occurred_at" timestamp with time zone NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"request_key" text,
	"request_hash" text,
	CONSTRAINT "commerce_site_stock_movements_ck" CHECK ("commerce_site_stock_movements"."kind" in ('receipt', 'receipt_correction', 'supplier_return', 'supplier_return_cancelled', 'replacement', 'issue', 'consumption', 'crew_return', 'waste', 'count_gain', 'count_loss', 'count_match', 'transfer_out', 'transfer_in', 'transfer_delivered', 'transfer_loss', 'transfer_cancelled', 'reversal') and "commerce_site_stock_movements"."from_bucket" in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and "commerce_site_stock_movements"."to_bucket" in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and "commerce_site_stock_movements"."from_bucket" <> "commerce_site_stock_movements"."to_bucket" and ("commerce_site_stock_movements"."quantity" between 1 and 10000000 or ("commerce_site_stock_movements"."kind" = 'count_match' and "commerce_site_stock_movements"."quantity" = 0)) and ("commerce_site_stock_movements"."order_id" is null) = ("commerce_site_stock_movements"."line_no" is null) and ("commerce_site_stock_movements"."kind" = 'issue') = ("commerce_site_stock_movements"."crew" is not null) and ("commerce_site_stock_movements"."crew" is null or char_length("commerce_site_stock_movements"."crew") between 1 and 80) and ("commerce_site_stock_movements"."work_package" is null or char_length("commerce_site_stock_movements"."work_package") between 1 and 80) and ("commerce_site_stock_movements"."reason" is null or "commerce_site_stock_movements"."reason" in ('breakage', 'offcut', 'spoiled', 'theft', 'other')) and ("commerce_site_stock_movements"."note" is null or char_length("commerce_site_stock_movements"."note") between 1 and 500) and ("commerce_site_stock_movements"."kind" = 'reversal') = ("commerce_site_stock_movements"."reverses_id" is not null) and ("commerce_site_stock_movements"."expected" is null) = ("commerce_site_stock_movements"."counted" is null) and ("commerce_site_stock_movements"."counted" is null or ("commerce_site_stock_movements"."counted" >= 0 and "commerce_site_stock_movements"."expected" >= 0)) and ("commerce_site_stock_movements"."request_key" is null) = ("commerce_site_stock_movements"."request_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "commerce_site_stock_transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"from_context_id" text NOT NULL,
	"to_context_id" text NOT NULL,
	"status" text NOT NULL,
	"lines" jsonb NOT NULL,
	"note" text,
	"discrepancy_note" text,
	"dispatched_by" text NOT NULL,
	"dispatched_at" timestamp with time zone NOT NULL,
	"received_by" text,
	"received_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_site_stock_transfers_ck" CHECK ("commerce_site_stock_transfers"."status" in ('in_transit', 'received', 'cancelled') and "commerce_site_stock_transfers"."from_context_id" <> "commerce_site_stock_transfers"."to_context_id" and jsonb_array_length("commerce_site_stock_transfers"."lines") between 1 and 50 and ("commerce_site_stock_transfers"."note" is null or char_length("commerce_site_stock_transfers"."note") between 1 and 500) and ("commerce_site_stock_transfers"."discrepancy_note" is null or char_length("commerce_site_stock_transfers"."discrepancy_note") between 1 and 500) and ("commerce_site_stock_transfers"."status" = 'received') = ("commerce_site_stock_transfers"."received_at" is not null) and ("commerce_site_stock_transfers"."received_at" is null) = ("commerce_site_stock_transfers"."received_by" is null) and ("commerce_site_stock_transfers"."status" = 'cancelled') = ("commerce_site_stock_transfers"."cancelled_at" is not null) and ("commerce_site_stock_transfers"."cancelled_at" is null) = ("commerce_site_stock_transfers"."cancelled_by" is null) and "commerce_site_stock_transfers"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_site_custodians" (
	"context_id" text NOT NULL,
	"user_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"assigned_by" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_site_custodians_context_id_user_id_pk" PRIMARY KEY("context_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "commerce_site_stock" ADD CONSTRAINT "commerce_site_stock_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_balance_id_commerce_site_stock_id_fk" FOREIGN KEY ("balance_id") REFERENCES "commerce_site_stock"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_issue_id_commerce_site_stock_movements_id_fk" FOREIGN KEY ("issue_id") REFERENCES "commerce_site_stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_transfer_id_commerce_site_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "commerce_site_stock_transfers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_return_id_commerce_returns_id_fk" FOREIGN KEY ("return_id") REFERENCES "commerce_returns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_reverses_id_commerce_site_stock_movements_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "commerce_site_stock_movements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_transfers" ADD CONSTRAINT "commerce_site_stock_transfers_from_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("from_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_transfers" ADD CONSTRAINT "commerce_site_stock_transfers_to_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("to_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_custodians" ADD CONSTRAINT "commerce_site_custodians_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_site_stock_uq" ON "commerce_site_stock" USING btree ("context_id","variant_id","unit","lot");--> statement-breakpoint
CREATE INDEX "commerce_site_stock_org_idx" ON "commerce_site_stock" USING btree ("buyer_org_id","variant_id");--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_balance_idx" ON "commerce_site_stock_movements" USING btree ("balance_id","recorded_at");--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_site_idx" ON "commerce_site_stock_movements" USING btree ("context_id","recorded_at");--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_order_idx" ON "commerce_site_stock_movements" USING btree ("order_id","line_no") WHERE "commerce_site_stock_movements"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_issue_idx" ON "commerce_site_stock_movements" USING btree ("issue_id") WHERE "commerce_site_stock_movements"."issue_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_return_idx" ON "commerce_site_stock_movements" USING btree ("return_id") WHERE "commerce_site_stock_movements"."return_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_transfer_idx" ON "commerce_site_stock_movements" USING btree ("transfer_id") WHERE "commerce_site_stock_movements"."transfer_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_site_stock_movements_reverses_uq" ON "commerce_site_stock_movements" USING btree ("reverses_id") WHERE "commerce_site_stock_movements"."reverses_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_site_stock_movements_key_uq" ON "commerce_site_stock_movements" USING btree ("buyer_org_id","request_key") WHERE "commerce_site_stock_movements"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "commerce_site_stock_transfers_from_idx" ON "commerce_site_stock_transfers" USING btree ("from_context_id","status");--> statement-breakpoint
CREATE INDEX "commerce_site_stock_transfers_to_idx" ON "commerce_site_stock_transfers" USING btree ("to_context_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_site_stock_transfers_key_uq" ON "commerce_site_stock_transfers" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_site_custodians_user_idx" ON "commerce_site_custodians" USING btree ("user_id");--> statement-breakpoint
-- S2: a movement is kept as written; a correction is another movement.
CREATE FUNCTION commerce_site_stock_movements_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'site stock movements are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_site_stock_movements_kept BEFORE UPDATE OR DELETE ON commerce_site_stock_movements
  FOR EACH ROW EXECUTE FUNCTION commerce_site_stock_movements_kept();
