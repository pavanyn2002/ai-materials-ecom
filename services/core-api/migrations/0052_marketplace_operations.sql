CREATE TABLE "catalogue_proposals" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"submitted_by" text NOT NULL,
	"title" text NOT NULL,
	"brand" text NOT NULL,
	"model" text NOT NULL,
	"category_id" text,
	"hsn" text,
	"gtin" text,
	"note" text,
	"status" text NOT NULL,
	"product_id" text,
	"decision_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_proposals_ck" CHECK ("catalogue_proposals"."status" in ('open', 'accepted', 'rejected', 'withdrawn') and ("catalogue_proposals"."status" = 'accepted') = ("catalogue_proposals"."product_id" is not null) and ("catalogue_proposals"."status" in ('open', 'withdrawn') or "catalogue_proposals"."decided_at" is not null) and ("catalogue_proposals"."status" <> 'rejected' or "catalogue_proposals"."decision_note" is not null))
);
--> statement-breakpoint
CREATE TABLE "commerce_order_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"note" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_notes_ck" CHECK (char_length("commerce_order_notes"."note") between 3 and 1000)
);
--> statement-breakpoint
ALTER TABLE "catalogue_collections" ADD COLUMN "category_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "blocked_by" text;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "block_reason" text;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD CONSTRAINT "catalogue_proposals_category_id_catalogue_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "catalogue_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD CONSTRAINT "catalogue_proposals_product_id_catalogue_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalogue_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_notes" ADD CONSTRAINT "commerce_order_notes_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalogue_proposals_queue_idx" ON "catalogue_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "catalogue_proposals_seller_idx" ON "catalogue_proposals" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_proposals_open_uq" ON "catalogue_proposals" USING btree ("seller_org_id",lower("brand"),lower("model")) WHERE "catalogue_proposals"."status" = 'open';--> statement-breakpoint
CREATE INDEX "commerce_order_notes_order_idx" ON "commerce_order_notes" USING btree ("order_id","created_at");--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD CONSTRAINT "commerce_price_items_block_ck" CHECK (("commerce_price_items"."blocked_at" is null) = ("commerce_price_items"."block_reason" is null) and ("commerce_price_items"."blocked_at" is null) = ("commerce_price_items"."blocked_by" is null));