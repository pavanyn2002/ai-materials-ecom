ALTER TABLE "materials_order_claims" ADD COLUMN "reject_requested_by" text;--> statement-breakpoint
ALTER TABLE "materials_order_claims" ADD COLUMN "reject_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_order_claims" ADD COLUMN "reject_request_note" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_order_claims" ADD CONSTRAINT "materials_order_claims_reject_request_ck" CHECK (("materials_order_claims"."reject_requested_by" is null) = ("materials_order_claims"."reject_requested_at" is null) and ("materials_order_claims"."reject_requested_by" is null) = ("materials_order_claims"."reject_request_note" is null));--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_acknowledged_ck" CHECK ("materials_orders"."acknowledged_at" is null or "materials_orders"."delivered_at" is not null);