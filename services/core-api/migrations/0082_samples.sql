CREATE TABLE "commerce_cart_samples" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"offer_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_sample_offers" (
	"id" text PRIMARY KEY NOT NULL,
	"offer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"price_paise" bigint NOT NULL,
	"stock" integer NOT NULL,
	"next_day" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_sample_offers_offer_id_unique" UNIQUE("offer_id"),
	CONSTRAINT "commerce_sample_offers_ck" CHECK ("commerce_sample_offers"."price_paise" > 0 and "commerce_sample_offers"."price_paise" <= 500000 and "commerce_sample_offers"."stock" >= 0 and "commerce_sample_offers"."status" in ('active', 'paused'))
);
--> statement-breakpoint
CREATE TABLE "commerce_sample_refunds" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"customer_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"product_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"sample_paid_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone NOT NULL,
	"window_ends_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"product_order_id" text,
	"due_at" timestamp with time zone,
	"refund_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"requested_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"tried_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_sample_refunds_ck" CHECK ("commerce_sample_refunds"."status" in ('waiting', 'due', 'requested', 'refunded', 'expired') and "commerce_sample_refunds"."amount_paise" > 0 and "commerce_sample_refunds"."attempts" >= 0 and "commerce_sample_refunds"."window_ends_at" > "commerce_sample_refunds"."delivered_at" and ("commerce_sample_refunds"."status" in ('waiting', 'expired') or ("commerce_sample_refunds"."product_order_id" is not null and "commerce_sample_refunds"."due_at" is not null)) and ("commerce_sample_refunds"."status" not in ('requested', 'refunded') or ("commerce_sample_refunds"."refund_id" is not null and "commerce_sample_refunds"."requested_at" is not null)) and ("commerce_sample_refunds"."status" <> 'refunded' or "commerce_sample_refunds"."refunded_at" is not null) and ("commerce_sample_refunds"."status" <> 'expired' or "commerce_sample_refunds"."expired_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "sample" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_cart_samples" ADD CONSTRAINT "commerce_cart_samples_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_sample_offers" ADD CONSTRAINT "commerce_sample_offers_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_sample_refunds" ADD CONSTRAINT "commerce_sample_refunds_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_sample_refunds" ADD CONSTRAINT "commerce_sample_refunds_product_order_id_materials_orders_id_fk" FOREIGN KEY ("product_order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_cart_samples_uq" ON "commerce_cart_samples" USING btree ("customer_id","variant_id");--> statement-breakpoint
CREATE INDEX "commerce_sample_offers_variant_idx" ON "commerce_sample_offers" USING btree ("variant_id","status");--> statement-breakpoint
CREATE INDEX "commerce_sample_offers_seller_idx" ON "commerce_sample_offers" USING btree ("seller_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_sample_refunds_line_uq" ON "commerce_sample_refunds" USING btree ("order_id","line_no");--> statement-breakpoint
CREATE INDEX "commerce_sample_refunds_match_idx" ON "commerce_sample_refunds" USING btree ("customer_id","product_id","status");--> statement-breakpoint
CREATE INDEX "commerce_sample_refunds_status_idx" ON "commerce_sample_refunds" USING btree ("status","window_ends_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_sample_refunds_refund_uq" ON "commerce_sample_refunds" USING btree ("refund_id");--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_sample_ck" CHECK (not "materials_orders"."sample" or ("materials_orders"."kind" = 'marketplace' and "materials_orders"."freight_paise" = 0 and "materials_orders"."freight_gst_paise" = 0));