CREATE TABLE "logistics_holidays" (
	"date" date PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "logistics_parcel_defaults" (
	"category_id" text PRIMARY KEY NOT NULL,
	"weight_grams" integer NOT NULL,
	"length_mm" integer NOT NULL,
	"width_mm" integer NOT NULL,
	"height_mm" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "logistics_parcel_defaults_ck" CHECK ("logistics_parcel_defaults"."weight_grams" > 0 and "logistics_parcel_defaults"."length_mm" > 0 and "logistics_parcel_defaults"."width_mm" > 0 and "logistics_parcel_defaults"."height_mm" > 0)
);
--> statement-breakpoint
CREATE TABLE "logistics_shipments" (
	"id" text PRIMARY KEY NOT NULL,
	"reference_kind" text NOT NULL,
	"reference_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"awb" text,
	"status" text NOT NULL,
	"pickup_pincode" text NOT NULL,
	"delivery_pincode" text NOT NULL,
	"pickup_address" jsonb NOT NULL,
	"delivery_address" jsonb NOT NULL,
	"items" jsonb NOT NULL,
	"parcels" jsonb NOT NULL,
	"weight_grams" integer NOT NULL,
	"chargeable_weight_grams" integer NOT NULL,
	"declared_value_paise" bigint NOT NULL,
	"carrier_rate_paise" bigint NOT NULL,
	"margin_bps" integer NOT NULL,
	"freight_paise" bigint NOT NULL,
	"freight_gst_rate_bps" integer NOT NULL,
	"freight_gst_paise" bigint NOT NULL,
	"freight_total_paise" bigint NOT NULL,
	"lead_days" integer NOT NULL,
	"transit_days" integer NOT NULL,
	"ready_date" date NOT NULL,
	"pickup_date" date NOT NULL,
	"promised_date" date NOT NULL,
	"eway_bill_number" text,
	"eway_bill_valid_until" timestamp with time zone,
	"invoice_number" text,
	"booked_at" timestamp with time zone,
	"picked_up_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"failure_note" text,
	"last_event_at" timestamp with time zone,
	"polled_at" timestamp with time zone,
	"pod_method" text,
	"pod_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"pod_received_by" text,
	"pod_otp_verified" boolean,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "logistics_shipments_money_ck" CHECK ("logistics_shipments"."carrier_rate_paise" >= 0 and "logistics_shipments"."freight_paise" >= "logistics_shipments"."carrier_rate_paise" and "logistics_shipments"."freight_gst_paise" >= 0 and "logistics_shipments"."freight_total_paise" = "logistics_shipments"."freight_paise" + "logistics_shipments"."freight_gst_paise" and "logistics_shipments"."declared_value_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "logistics_tracking_events" (
	"id" text PRIMARY KEY NOT NULL,
	"shipment_id" text NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"status" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"location" text,
	"note" text,
	"via" text NOT NULL,
	"outcome" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD COLUMN "shipping_weight_grams" integer;--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD COLUMN "shipping_length_mm" integer;--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD COLUMN "shipping_width_mm" integer;--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD COLUMN "shipping_height_mm" integer;--> statement-breakpoint
ALTER TABLE "logistics_tracking_events" ADD CONSTRAINT "logistics_tracking_events_shipment_id_logistics_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "logistics_shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "logistics_shipments_reference_uq" ON "logistics_shipments" USING btree ("reference_kind","reference_id") WHERE "logistics_shipments"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "logistics_shipments_provider_ref_uq" ON "logistics_shipments" USING btree ("provider","provider_ref");--> statement-breakpoint
CREATE INDEX "logistics_shipments_poll_idx" ON "logistics_shipments" USING btree ("status","polled_at");--> statement-breakpoint
CREATE INDEX "logistics_shipments_seller_idx" ON "logistics_shipments" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "logistics_tracking_events_uq" ON "logistics_tracking_events" USING btree ("provider","event_id");--> statement-breakpoint
CREATE INDEX "logistics_tracking_events_shipment_idx" ON "logistics_tracking_events" USING btree ("shipment_id","at");--> statement-breakpoint
CREATE INDEX "logistics_tracking_events_pending_idx" ON "logistics_tracking_events" USING btree ("received_at") WHERE "logistics_tracking_events"."outcome" = 'pending';--> statement-breakpoint
ALTER TABLE "catalogue_variants" ADD CONSTRAINT "catalogue_variants_shipping_ck" CHECK (("catalogue_variants"."shipping_weight_grams" is null or "catalogue_variants"."shipping_weight_grams" > 0) and (("catalogue_variants"."shipping_length_mm" is null and "catalogue_variants"."shipping_width_mm" is null and "catalogue_variants"."shipping_height_mm" is null) or ("catalogue_variants"."shipping_length_mm" > 0 and "catalogue_variants"."shipping_width_mm" > 0 and "catalogue_variants"."shipping_height_mm" > 0)));--> statement-breakpoint
-- The states and the columns they need (logistics.md §2, §3): the carrier's booking from `booked`
-- on, an e-way bill above ₹50,000 once booked (L3), a delivery's proof (L6) and a cancellation's
-- reason. 5000000 paise is R1-11's EWAY_BILL_THRESHOLD_PAISE.
ALTER TABLE logistics_shipments ADD CONSTRAINT logistics_shipments_ck CHECK (
  status IN ('quoted', 'booked', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered',
    'failed', 'cancelled', 'returned')
  AND reference_kind IN ('materials_order', 'seller_order')
  AND pickup_pincode ~ '^[1-9][0-9]{5}$' AND delivery_pincode ~ '^[1-9][0-9]{5}$'
  AND margin_bps BETWEEN 0 AND 10000 AND freight_gst_rate_bps BETWEEN 0 AND 10000
  AND lead_days >= 0 AND transit_days >= 0
  AND ready_date <= pickup_date AND pickup_date <= promised_date
  AND jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 50
  AND (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$')
  AND (status IN ('quoted', 'cancelled')
    OR (provider_ref IS NOT NULL AND awb IS NOT NULL AND booked_at IS NOT NULL))
  AND (status IN ('quoted', 'cancelled') OR declared_value_paise <= 5000000
    OR eway_bill_number IS NOT NULL)
  AND (status <> 'delivered' OR (delivered_at IS NOT NULL AND pod_received_by IS NOT NULL
    AND ((pod_method = 'photo' AND cardinality(pod_photo_ids) > 0)
      OR (pod_method = 'otp' AND pod_otp_verified))))
  AND (status <> 'cancelled' OR (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE logistics_tracking_events ADD CONSTRAINT logistics_tracking_events_ck CHECK (
  status IN ('picked_up', 'in_transit', 'out_for_delivery', 'delivered', 'failed', 'returned',
    'info')
  AND via IN ('webhook', 'poll')
  AND outcome IN ('applied', 'stale', 'ignored', 'pending')
);
