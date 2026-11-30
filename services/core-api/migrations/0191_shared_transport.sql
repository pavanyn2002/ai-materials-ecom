-- Shared transport, a pilot (docs/design/shared-transport.md; plan TD-24). Written by
-- hand, as drizzle-kit would write it. Chained on 0185's snapshot; the lane rechains it at the
-- batch.
--
-- commerce_shared_transport_suppliers: a supplier's own choice to share vehicles (S2).
-- commerce_shared_trips: a trip as the buyer chose it at checkout, one per checkout (S11).
-- commerce_shared_trip_stops: each seller order's stop, its window, basis and share with GST, and
-- its own freight apart. Kept as written: only Ops' order and windows may change (S12).
CREATE TABLE "commerce_shared_transport_suppliers" (
	"seller_org_id" text PRIMARY KEY NOT NULL,
	"opted_in" boolean NOT NULL,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_shared_transport_suppliers_ck" CHECK ("commerce_shared_transport_suppliers"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_shared_trips" (
	"id" text PRIMARY KEY NOT NULL,
	"checkout_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"buyer_org_id" text,
	"city" text NOT NULL,
	"vehicle_class" text NOT NULL,
	"allocation" text NOT NULL,
	"stops" integer NOT NULL,
	"freight_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"gst_paise" bigint NOT NULL,
	"own_freight_paise" bigint NOT NULL,
	"stop_charge_paise" bigint NOT NULL,
	"lead_days" integer NOT NULL,
	"ready_date" date NOT NULL,
	"pickup_date" date NOT NULL,
	"promised_date" date NOT NULL,
	"version" integer NOT NULL,
	"sequenced_by" text,
	"sequenced_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_shared_trips_ck" CHECK ("commerce_shared_trips"."vehicle_class" in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck') and "commerce_shared_trips"."allocation" in ('weight', 'volume', 'value', 'equal') and "commerce_shared_trips"."stops" >= 2 and "commerce_shared_trips"."freight_paise" >= 0 and "commerce_shared_trips"."gst_paise" >= 0 and "commerce_shared_trips"."stop_charge_paise" >= 0 and "commerce_shared_trips"."freight_paise" <= "commerce_shared_trips"."own_freight_paise" and "commerce_shared_trips"."gst_rate_bps" between 0 and 10000 and "commerce_shared_trips"."lead_days" >= 0 and "commerce_shared_trips"."ready_date" <= "commerce_shared_trips"."pickup_date" and "commerce_shared_trips"."pickup_date" <= "commerce_shared_trips"."promised_date" and "commerce_shared_trips"."version" >= 1 and ("commerce_shared_trips"."sequenced_by" is null) = ("commerce_shared_trips"."sequenced_at" is null))
);
--> statement-breakpoint
CREATE TABLE "commerce_shared_trip_stops" (
	"order_id" text PRIMARY KEY NOT NULL,
	"trip_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"seq" integer NOT NULL,
	"window_from" text NOT NULL,
	"window_to" text NOT NULL,
	"basis" bigint NOT NULL,
	"weight_grams" integer NOT NULL,
	"volume_litres" integer NOT NULL,
	"share_paise" bigint NOT NULL,
	"share_gst_paise" bigint NOT NULL,
	"own_freight_paise" bigint NOT NULL,
	CONSTRAINT "commerce_shared_trip_stops_ck" CHECK ("commerce_shared_trip_stops"."seq" >= 1 and "commerce_shared_trip_stops"."window_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_shared_trip_stops"."window_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_shared_trip_stops"."window_from" < "commerce_shared_trip_stops"."window_to" and "commerce_shared_trip_stops"."basis" >= 0 and "commerce_shared_trip_stops"."weight_grams" >= 0 and "commerce_shared_trip_stops"."volume_litres" >= 0 and "commerce_shared_trip_stops"."share_paise" >= 0 and "commerce_shared_trip_stops"."share_gst_paise" >= 0 and "commerce_shared_trip_stops"."share_paise" <= "commerce_shared_trip_stops"."own_freight_paise")
);
--> statement-breakpoint
ALTER TABLE "commerce_shared_trips" ADD CONSTRAINT "commerce_shared_trips_checkout_id_commerce_checkouts_id_fk" FOREIGN KEY ("checkout_id") REFERENCES "commerce_checkouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_shared_trip_stops" ADD CONSTRAINT "commerce_shared_trip_stops_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_shared_trip_stops" ADD CONSTRAINT "commerce_shared_trip_stops_trip_id_commerce_shared_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "commerce_shared_trips"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_shared_trips_checkout_uq" ON "commerce_shared_trips" USING btree ("checkout_id");--> statement-breakpoint
CREATE INDEX "commerce_shared_trips_customer_idx" ON "commerce_shared_trips" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "commerce_shared_trips_pickup_idx" ON "commerce_shared_trips" USING btree ("pickup_date");--> statement-breakpoint
CREATE INDEX "commerce_shared_trip_stops_trip_idx" ON "commerce_shared_trip_stops" USING btree ("trip_id","seq");--> statement-breakpoint
CREATE INDEX "commerce_shared_trip_stops_seller_idx" ON "commerce_shared_trip_stops" USING btree ("seller_org_id");--> statement-breakpoint
-- S11, S12: a stop is kept as written; only its place in the order and its window may change
-- (Ops, before the trip is under way). Its share, its basis and its own freight never do.
CREATE FUNCTION commerce_shared_trip_stops_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shared trip stops are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'seq' - 'window_from' - 'window_to') IS DISTINCT FROM (to_jsonb(OLD) - 'seq' - 'window_from' - 'window_to') THEN
    RAISE EXCEPTION 'shared trip stops are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_shared_trip_stops_kept BEFORE UPDATE OR DELETE ON commerce_shared_trip_stops
  FOR EACH ROW EXECUTE FUNCTION commerce_shared_trip_stops_kept();
