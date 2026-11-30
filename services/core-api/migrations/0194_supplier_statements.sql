-- Supplier statements, performance and distribution (docs/design/supplier-statements.md;
-- plan TD-18). Written by hand, as drizzle-kit would write it. Chained on 0191's snapshot
-- (batch 13); the lane rechains it at the batch.
--
-- commerce_supplier_account_entries: the supplier's account, one final fact of an order's money
-- per row (a sale, a completed refund, a release's deductions, a settled payout), each naming the
-- record it comes from; written once (S1, I1: a trigger refuses changes). No personal data.
-- commerce_supplier_account_orders: each order's posting: when last read from Payments, when
-- released, whether it is closed, and what disagrees (S2, S5, S6). No personal data.
-- commerce_performance_corrections: a supplier's request that one order be left out of one
-- performance figure, decided by Ops once (S10). Member ids and the supplier's own words only.
CREATE TABLE "commerce_supplier_account_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"order_id" text NOT NULL,
	"location_id" text,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"ref" text NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_account_entries_ck" CHECK ("commerce_supplier_account_entries"."kind" in ('sale', 'refund', 'freight', 'commission', 'tds', 'tcs', 'withholding', 'payout') and "commerce_supplier_account_entries"."amount_paise" <> 0 and ("commerce_supplier_account_entries"."kind" = 'sale') = ("commerce_supplier_account_entries"."amount_paise" > 0) and char_length("commerce_supplier_account_entries"."ref") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "commerce_supplier_account_orders" (
	"order_id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"location_id" text,
	"released_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"mismatch_paise" bigint NOT NULL,
	"commerce_refunded_paise" bigint,
	"payments_refunded_paise" bigint,
	"posted_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "commerce_supplier_account_orders_ck" CHECK (("commerce_supplier_account_orders"."commerce_refunded_paise" is null) = ("commerce_supplier_account_orders"."payments_refunded_paise" is null) and "commerce_supplier_account_orders"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_performance_corrections" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"order_id" text NOT NULL,
	"metric" text NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_performance_corrections_ck" CHECK ("commerce_performance_corrections"."metric" in ('on_time', 'in_full', 'accept_response', 'cancellations', 'shortages', 'quality_rejections', 'dispute_resolution', 'invoice_match') and "commerce_performance_corrections"."status" in ('open', 'accepted', 'rejected') and char_length("commerce_performance_corrections"."reason") between 3 and 500 and ("commerce_performance_corrections"."status" = 'open') = ("commerce_performance_corrections"."decided_at" is null) and ("commerce_performance_corrections"."decided_at" is null) = ("commerce_performance_corrections"."decided_by" is null) and ("commerce_performance_corrections"."decision_note" is null or char_length("commerce_performance_corrections"."decision_note") between 3 and 500) and "commerce_performance_corrections"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_supplier_account_entries" ADD CONSTRAINT "commerce_supplier_account_entries_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_account_orders" ADD CONSTRAINT "commerce_supplier_account_orders_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_performance_corrections" ADD CONSTRAINT "commerce_performance_corrections_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_account_entries_fact_uq" ON "commerce_supplier_account_entries" USING btree ("order_id","kind","ref");--> statement-breakpoint
CREATE INDEX "commerce_supplier_account_entries_seller_idx" ON "commerce_supplier_account_entries" USING btree ("seller_org_id","occurred_at");--> statement-breakpoint
CREATE INDEX "commerce_supplier_account_orders_seller_idx" ON "commerce_supplier_account_orders" USING btree ("seller_org_id");--> statement-breakpoint
CREATE INDEX "commerce_supplier_account_orders_open_idx" ON "commerce_supplier_account_orders" USING btree ("posted_at") WHERE "commerce_supplier_account_orders"."closed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_performance_corrections_standing_uq" ON "commerce_performance_corrections" USING btree ("order_id","metric") WHERE "commerce_performance_corrections"."status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "commerce_performance_corrections_seller_idx" ON "commerce_performance_corrections" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE INDEX "commerce_performance_corrections_status_idx" ON "commerce_performance_corrections" USING btree ("status","requested_at");--> statement-breakpoint
-- I1: an entry is kept as written; nothing is updated or deleted (a truncate in tests is not a
-- delete).
CREATE FUNCTION commerce_supplier_account_entries_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a supplier account entry is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_supplier_account_entries_kept BEFORE UPDATE OR DELETE ON commerce_supplier_account_entries
  FOR EACH ROW EXECUTE FUNCTION commerce_supplier_account_entries_kept();
