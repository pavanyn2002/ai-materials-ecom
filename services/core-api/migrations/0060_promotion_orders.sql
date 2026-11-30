CREATE TABLE "commerce_cart_coupons" (
	"customer_id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "discount_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "promotions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "contribution_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "contribution_returned_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_discount_ck" CHECK ("commerce_checkouts"."discount_paise" >= 0 and "commerce_checkouts"."discount_paise" < "commerce_checkouts"."total_paise" and jsonb_typeof("commerce_checkouts"."promotions") = 'array');--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_contribution_ck" CHECK ("materials_orders"."contribution_paise" >= 0 and "materials_orders"."contribution_returned_paise" between 0 and "materials_orders"."contribution_paise" and "materials_orders"."contribution_paise" < "materials_orders"."amount_paise" + "materials_orders"."freight_paise" + "materials_orders"."freight_gst_paise" and ("materials_orders"."kind" = 'marketplace' or "materials_orders"."contribution_paise" = 0));