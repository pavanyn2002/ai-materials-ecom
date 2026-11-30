-- Purchase orders (docs/design/purchasing.md §9; plan TD-06). Written by hand, as
-- drizzle-kit would write it; its snapshot follows 0176's.
--
-- commerce_purchase_orders: the buyer's numbered commercial record over one seller order
-- (materials_orders) of a business's checkout: a draft from the placement, numbered in the
-- business's series when the order is paid, cancelled with the order.
-- commerce_purchase_order_revisions: each revision's terms as they stood (both parties, lines,
-- freight, site, date wanted, payment, approval), written once: a trigger refuses any update or
-- delete.
-- commerce_purchase_order_acknowledgments: the supplier's acknowledgment of one revision's terms
-- (who, when, how), written once: the same trigger.
-- commerce_purchase_order_series: the next number of a business's series, taken under its row
-- lock (as pos_series).
--
-- A personal order has no row here. Settings commerce.purchase_orders.* are code defaults
-- (settings.ts); no new permission, no config row, no change to an existing table.
CREATE TABLE "commerce_purchase_order_acknowledgments" (
	"purchase_order_id" text NOT NULL,
	"revision" integer NOT NULL,
	"acknowledged_by" text NOT NULL,
	"via" text NOT NULL,
	"acknowledged_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_purchase_order_acknowledgments_pk" PRIMARY KEY("purchase_order_id","revision"),
	CONSTRAINT "commerce_purchase_order_acknowledgments_ck" CHECK ("commerce_purchase_order_acknowledgments"."via" in ('accept', 'acknowledge', 'cancel'))
);
--> statement-breakpoint
CREATE TABLE "commerce_purchase_order_revisions" (
	"purchase_order_id" text NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"body" jsonb NOT NULL,
	"changed" text[] DEFAULT '{}' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_purchase_order_revisions_pk" PRIMARY KEY("purchase_order_id","revision"),
	CONSTRAINT "commerce_purchase_order_revisions_ck" CHECK ("commerce_purchase_order_revisions"."revision" >= 1 and "commerce_purchase_order_revisions"."kind" in ('issued', 'amended', 'cancelled') and ("commerce_purchase_order_revisions"."revision" = 1) = ("commerce_purchase_order_revisions"."kind" = 'issued') and jsonb_typeof("commerce_purchase_order_revisions"."body") = 'object' and octet_length("commerce_purchase_order_revisions"."body"::text) <= 262144 and cardinality("commerce_purchase_order_revisions"."changed") <= 10)
);
--> statement-breakpoint
CREATE TABLE "commerce_purchase_order_series" (
	"buyer_org_id" text NOT NULL,
	"period" text NOT NULL,
	"next_number" integer NOT NULL,
	CONSTRAINT "commerce_purchase_order_series_pk" PRIMARY KEY("buyer_org_id","period"),
	CONSTRAINT "commerce_purchase_order_series_ck" CHECK ("commerce_purchase_order_series"."next_number" between 1 and 1000000000)
);
--> statement-breakpoint
CREATE TABLE "commerce_purchase_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"order_id" text NOT NULL,
	"checkout_id" text NOT NULL,
	"number" text,
	"status" text NOT NULL,
	"revision" integer NOT NULL,
	"acknowledged_revision" integer,
	"placement" jsonb NOT NULL,
	"approval_id" text,
	"issued_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_purchase_orders_ck" CHECK ("commerce_purchase_orders"."status" in ('draft', 'issued', 'cancelled') and ("commerce_purchase_orders"."status" = 'draft') = ("commerce_purchase_orders"."number" is null) and ("commerce_purchase_orders"."status" = 'draft') = ("commerce_purchase_orders"."revision" = 0) and ("commerce_purchase_orders"."status" = 'draft') = ("commerce_purchase_orders"."issued_at" is null) and "commerce_purchase_orders"."revision" >= 0 and ("commerce_purchase_orders"."number" is null or char_length("commerce_purchase_orders"."number") between 1 and 40) and ("commerce_purchase_orders"."acknowledged_revision" is null or "commerce_purchase_orders"."acknowledged_revision" between 1 and "commerce_purchase_orders"."revision") and ("commerce_purchase_orders"."status" = 'cancelled') = ("commerce_purchase_orders"."cancelled_at" is not null) and "commerce_purchase_orders"."version" >= 1 and jsonb_typeof("commerce_purchase_orders"."placement") = 'object')
);
--> statement-breakpoint
ALTER TABLE "commerce_purchase_order_acknowledgments" ADD CONSTRAINT "commerce_purchase_order_acknowledgments_revision_fk" FOREIGN KEY ("purchase_order_id","revision") REFERENCES "commerce_purchase_order_revisions"("purchase_order_id","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_purchase_order_revisions" ADD CONSTRAINT "commerce_purchase_order_revisions_po_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "commerce_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_purchase_orders" ADD CONSTRAINT "commerce_purchase_orders_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_purchase_orders_order_uq" ON "commerce_purchase_orders" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_purchase_orders_number_uq" ON "commerce_purchase_orders" USING btree ("buyer_org_id","number") WHERE "commerce_purchase_orders"."number" is not null;--> statement-breakpoint
CREATE INDEX "commerce_purchase_orders_buyer_idx" ON "commerce_purchase_orders" USING btree ("buyer_org_id","status","issued_at");--> statement-breakpoint
CREATE INDEX "commerce_purchase_orders_seller_idx" ON "commerce_purchase_orders" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE INDEX "commerce_purchase_orders_checkout_idx" ON "commerce_purchase_orders" USING btree ("checkout_id");--> statement-breakpoint
-- A revision's terms and an acknowledgment are kept as written (0166's pattern).
CREATE FUNCTION commerce_purchase_order_record_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a purchase order''s % is kept as written (% on %)', TG_ARGV[0], TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_purchase_order_revisions_kept BEFORE UPDATE OR DELETE ON commerce_purchase_order_revisions
  FOR EACH ROW EXECUTE FUNCTION commerce_purchase_order_record_kept('revision');
--> statement-breakpoint
CREATE TRIGGER commerce_purchase_order_acknowledgments_kept BEFORE UPDATE OR DELETE ON commerce_purchase_order_acknowledgments
  FOR EACH ROW EXECUTE FUNCTION commerce_purchase_order_record_kept('acknowledgment');
