CREATE TABLE "commerce_order_transport" (
	"order_id" text PRIMARY KEY NOT NULL,
	"checkout_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"mode" text NOT NULL,
	"vehicle_class" text,
	"band" text NOT NULL,
	"freight_paise" bigint NOT NULL,
	"freight_gst_paise" bigint NOT NULL,
	"earliest_date" date,
	"window_from" text,
	"window_to" text,
	"check_status" text,
	"options" jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_transport_ck" CHECK ("commerce_order_transport"."mode" in ('seller', 'courier', 'truck', 'pickup') and "commerce_order_transport"."band" in ('local', 'city', 'region', 'outstation') and ("commerce_order_transport"."mode" = 'truck') = ("commerce_order_transport"."vehicle_class" is not null) and ("commerce_order_transport"."vehicle_class" is null or "commerce_order_transport"."vehicle_class" in ('three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and "commerce_order_transport"."freight_paise" >= 0 and "commerce_order_transport"."freight_gst_paise" >= 0 and ("commerce_order_transport"."check_status" is null or "commerce_order_transport"."check_status" in ('fits', 'review', 'unsuitable')) and "commerce_order_transport"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_transport_cards" (
	"seller_org_id" text PRIMARY KEY NOT NULL,
	"active" boolean NOT NULL,
	"courier" boolean NOT NULL,
	"pickup" boolean NOT NULL,
	"own_rates" jsonb,
	"trucks" jsonb NOT NULL,
	"prep_days" integer NOT NULL,
	"window_from" integer NOT NULL,
	"window_to" integer NOT NULL,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_transport_cards_ck" CHECK ("commerce_transport_cards"."version" >= 1 and "commerce_transport_cards"."prep_days" between 0 and 7 and "commerce_transport_cards"."window_from" between 0 and 22 and "commerce_transport_cards"."window_to" between 1 and 23 and "commerce_transport_cards"."window_from" < "commerce_transport_cards"."window_to" and jsonb_typeof("commerce_transport_cards"."trucks") = 'array')
);
--> statement-breakpoint
CREATE TABLE "commerce_transport_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"from_mode" text NOT NULL,
	"from_vehicle" text,
	"to_mode" text NOT NULL,
	"to_vehicle" text,
	"status" text NOT NULL,
	"note" text,
	"asked_by" text NOT NULL,
	"asked_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	CONSTRAINT "commerce_transport_changes_ck" CHECK ("commerce_transport_changes"."from_mode" in ('seller', 'courier', 'truck', 'pickup') and "commerce_transport_changes"."to_mode" in ('seller', 'courier', 'truck', 'pickup') and ("commerce_transport_changes"."from_mode" = 'truck') = ("commerce_transport_changes"."from_vehicle" is not null) and ("commerce_transport_changes"."to_mode" = 'truck') = ("commerce_transport_changes"."to_vehicle" is not null) and "commerce_transport_changes"."status" in ('asked', 'agreed', 'declined', 'withdrawn') and ("commerce_transport_changes"."status" = 'asked') = ("commerce_transport_changes"."decided_at" is null) and ("commerce_transport_changes"."decided_by" is null) = ("commerce_transport_changes"."decided_at" is null) and ("commerce_transport_changes"."note" is null or char_length("commerce_transport_changes"."note") <= 300))
);
--> statement-breakpoint
ALTER TABLE "commerce_order_transport" ADD CONSTRAINT "commerce_order_transport_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_transport" ADD CONSTRAINT "commerce_order_transport_checkout_id_commerce_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "commerce_checkouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_transport_changes" ADD CONSTRAINT "commerce_transport_changes_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_order_transport_seller_idx" ON "commerce_order_transport" USING btree ("seller_org_id");--> statement-breakpoint
CREATE INDEX "commerce_order_transport_checkout_idx" ON "commerce_order_transport" USING btree ("checkout_id");--> statement-breakpoint
CREATE INDEX "commerce_transport_changes_order_idx" ON "commerce_transport_changes" USING btree ("order_id","asked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_transport_changes_open_uq" ON "commerce_transport_changes" USING btree ("order_id") WHERE "commerce_transport_changes"."status" = 'asked';