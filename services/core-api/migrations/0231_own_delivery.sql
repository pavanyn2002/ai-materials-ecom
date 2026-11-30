CREATE TABLE "commerce_delivery_challans" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"dispatch_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"financial_year" text NOT NULL,
	"serial" integer NOT NULL,
	"number" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"issued_by" text NOT NULL,
	CONSTRAINT "commerce_delivery_challans_ck" CHECK ("commerce_delivery_challans"."serial" >= 1 and char_length("commerce_delivery_challans"."number") between 1 and 16 and "commerce_delivery_challans"."financial_year" ~ '^[0-9]{4}$')
);
--> statement-breakpoint
CREATE TABLE "commerce_delivery_codes" (
	"target_id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"dispatch_id" text,
	"issue" integer NOT NULL,
	"attempts" integer NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "commerce_delivery_codes_ck" CHECK ("commerce_delivery_codes"."issue" between 1 and 5 and "commerce_delivery_codes"."attempts" between 0 and 5 and ("commerce_delivery_codes"."confirmed_at" is null) = ("commerce_delivery_codes"."confirmed_by" is null) and ("commerce_delivery_codes"."dispatch_id" is null) = ("commerce_delivery_codes"."target_id" = "commerce_delivery_codes"."order_id") and "commerce_delivery_codes"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_delivery_challans" ADD CONSTRAINT "commerce_delivery_challans_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_delivery_codes" ADD CONSTRAINT "commerce_delivery_codes_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_delivery_challans_dispatch_uq" ON "commerce_delivery_challans" USING btree ("dispatch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_delivery_challans_serial_uq" ON "commerce_delivery_challans" USING btree ("seller_org_id","financial_year","serial");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_delivery_challans_number_uq" ON "commerce_delivery_challans" USING btree ("seller_org_id","number");--> statement-breakpoint
CREATE INDEX "commerce_delivery_challans_order_idx" ON "commerce_delivery_challans" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_delivery_codes_order_idx" ON "commerce_delivery_codes" USING btree ("order_id");