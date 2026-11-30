-- Vehicle suitability, store pickup and proof of handover (docs/design/handover.md; plan
-- TD-19). Written by hand, as drizzle-kit would write it.
--
-- logistics_shipments, commerce_site_facts: two larger vehicle classes, the pickup truck and the
-- truck (V1).
-- commerce_order_exceptions: the kind `handover_disputed` (H6).
-- commerce_pickup_bookings: a pickup order's slot and who may collect it; an identity document's
-- kind and last four characters only (P1, P2).
-- commerce_handovers: each handover of goods, delivered or collected, of an order or a part, with
-- who, when, where and its proof. Kept as written: only erasure may change who took them, the
-- document's last four, the device's position and the signature (a trigger).
-- commerce_handover_media: a photo or signature proves one handover only (H2). Kept as written.
-- commerce_handover_disputes: a buyer's dispute of a handover, with Ops' exception (H6).
ALTER TABLE "logistics_shipments" DROP CONSTRAINT "logistics_shipments_vehicle_ck";--> statement-breakpoint
ALTER TABLE "logistics_shipments" ADD CONSTRAINT "logistics_shipments_vehicle_ck" CHECK ("logistics_shipments"."vehicle_class" is null or "logistics_shipments"."vehicle_class" in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck'));--> statement-breakpoint
ALTER TABLE "commerce_site_facts" DROP CONSTRAINT "commerce_site_facts_ck";--> statement-breakpoint
ALTER TABLE "commerce_site_facts" ADD CONSTRAINT "commerce_site_facts_ck" CHECK ("commerce_site_facts"."owner_kind" in ('user', 'org') and "commerce_site_facts"."unloading_by" in ('buyer', 'supplier') and "commerce_site_facts"."lift" in ('none', 'passenger', 'goods') and "commerce_site_facts"."largest_vehicle" in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck') and "commerce_site_facts"."floor" between -5 and 100 and ("commerce_site_facts"."hours_from" is null) = ("commerce_site_facts"."hours_to" is null) and ("commerce_site_facts"."hours_from" is null or ("commerce_site_facts"."hours_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_site_facts"."hours_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_site_facts"."hours_from" < "commerce_site_facts"."hours_to")) and ("commerce_site_facts"."instructions" is null or char_length("commerce_site_facts"."instructions") between 1 and 500) and "commerce_site_facts"."version" >= 1);--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" DROP CONSTRAINT "commerce_order_exceptions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold', 'return_response', 'refund_failed', 'handover_disputed') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1);--> statement-breakpoint
CREATE TABLE "commerce_pickup_bookings" (
	"order_id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"slot_date" date NOT NULL,
	"slot_from" text NOT NULL,
	"slot_to" text NOT NULL,
	"collector" text NOT NULL,
	"collector_name" text,
	"collector_phone" text,
	"collector_id_kind" text,
	"collector_id_last4" text,
	"vehicle_class" text,
	"vehicle_number" text,
	"changes" integer NOT NULL,
	"cancelled_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_pickup_bookings_ck" CHECK ("commerce_pickup_bookings"."collector" in ('self', 'other') and "commerce_pickup_bookings"."slot_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_pickup_bookings"."slot_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_pickup_bookings"."slot_from" < "commerce_pickup_bookings"."slot_to" and ("commerce_pickup_bookings"."collector" = 'other') = ("commerce_pickup_bookings"."collector_name" is not null) and ("commerce_pickup_bookings"."collector_name" is null or char_length("commerce_pickup_bookings"."collector_name") between 1 and 120) and ("commerce_pickup_bookings"."collector_phone" is null or char_length("commerce_pickup_bookings"."collector_phone") between 1 and 20) and ("commerce_pickup_bookings"."collector_id_kind" is null) = ("commerce_pickup_bookings"."collector_id_last4" is null) and ("commerce_pickup_bookings"."collector_id_kind" is null or "commerce_pickup_bookings"."collector_id_kind" in ('aadhaar', 'driving_licence', 'voter_id', 'pan', 'passport', 'employee_id', 'other')) and ("commerce_pickup_bookings"."collector_id_last4" is null or char_length("commerce_pickup_bookings"."collector_id_last4") between 1 and 8) and ("commerce_pickup_bookings"."vehicle_class" is null or "commerce_pickup_bookings"."vehicle_class" in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and ("commerce_pickup_bookings"."vehicle_number" is null or char_length("commerce_pickup_bookings"."vehicle_number") between 4 and 15) and "commerce_pickup_bookings"."changes" >= 0 and "commerce_pickup_bookings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_handovers" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"dispatch_id" text,
	"seller_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"kind" text NOT NULL,
	"method" text NOT NULL,
	"handed_by_type" text NOT NULL,
	"handed_by" text,
	"received_by" text NOT NULL,
	"receiver_role" text NOT NULL,
	"collector_id_kind" text,
	"collector_id_last4" text,
	"place" text NOT NULL,
	"place_ref" text,
	"lat" double precision,
	"lng" double precision,
	"photo_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"signature_media_id" text,
	"code_verified" boolean NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_handovers_ck" CHECK ("commerce_handovers"."kind" in ('delivery', 'pickup') and "commerce_handovers"."method" in ('code', 'signature', 'photo') and "commerce_handovers"."handed_by_type" in ('seller', 'carrier', 'staff') and ("commerce_handovers"."handed_by_type" = 'carrier') = ("commerce_handovers"."handed_by" is null) and char_length("commerce_handovers"."received_by") between 1 and 120 and "commerce_handovers"."receiver_role" in ('buyer', 'collector', 'site_staff', 'other') and ("commerce_handovers"."collector_id_kind" is null) = ("commerce_handovers"."collector_id_last4" is null) and ("commerce_handovers"."collector_id_last4" is null or char_length("commerce_handovers"."collector_id_last4") between 1 and 8) and "commerce_handovers"."place" in ('site', 'counter') and ("commerce_handovers"."lat" is null) = ("commerce_handovers"."lng" is null) and ("commerce_handovers"."lat" is null or ("commerce_handovers"."lat" between -90 and 90 and "commerce_handovers"."lng" between -180 and 180)) and ("commerce_handovers"."method" <> 'signature' or "commerce_handovers"."signature_media_id" is not null or "commerce_handovers"."received_by" = '[erased]') and ("commerce_handovers"."method" <> 'code' or "commerce_handovers"."code_verified") and ("commerce_handovers"."method" <> 'photo' or cardinality("commerce_handovers"."photo_ids") > 0) and ("commerce_handovers"."kind" = 'pickup') = ("commerce_handovers"."place" = 'counter'))
);
--> statement-breakpoint
CREATE TABLE "commerce_handover_media" (
	"media_id" text PRIMARY KEY NOT NULL,
	"handover_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_handover_disputes" (
	"handover_id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"reason" text NOT NULL,
	"exception_id" text NOT NULL,
	"disputed_by" text NOT NULL,
	"disputed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_handover_disputes_ck" CHECK (char_length("commerce_handover_disputes"."reason") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "commerce_pickup_bookings" ADD CONSTRAINT "commerce_pickup_bookings_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_handovers" ADD CONSTRAINT "commerce_handovers_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_handovers" ADD CONSTRAINT "commerce_handovers_dispatch_id_commerce_order_dispatches_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "commerce_order_dispatches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_handover_media" ADD CONSTRAINT "commerce_handover_media_handover_id_commerce_handovers_id_fk" FOREIGN KEY ("handover_id") REFERENCES "commerce_handovers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_handover_disputes" ADD CONSTRAINT "commerce_handover_disputes_handover_id_commerce_handovers_id_fk" FOREIGN KEY ("handover_id") REFERENCES "commerce_handovers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_pickup_bookings_seller_idx" ON "commerce_pickup_bookings" USING btree ("seller_org_id","slot_date");--> statement-breakpoint
CREATE INDEX "commerce_pickup_bookings_customer_idx" ON "commerce_pickup_bookings" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_handovers_whole_uq" ON "commerce_handovers" USING btree ("order_id") WHERE "commerce_handovers"."dispatch_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_handovers_part_uq" ON "commerce_handovers" USING btree ("dispatch_id") WHERE "commerce_handovers"."dispatch_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_handovers_order_idx" ON "commerce_handovers" USING btree ("order_id","at");--> statement-breakpoint
CREATE INDEX "commerce_handovers_seller_idx" ON "commerce_handovers" USING btree ("seller_org_id","at");--> statement-breakpoint
CREATE INDEX "commerce_handovers_customer_idx" ON "commerce_handovers" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "commerce_handover_media_handover_idx" ON "commerce_handover_media" USING btree ("handover_id");--> statement-breakpoint
CREATE INDEX "commerce_handover_disputes_order_idx" ON "commerce_handover_disputes" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_handover_disputes_customer_idx" ON "commerce_handover_disputes" USING btree ("customer_id");--> statement-breakpoint
-- H1: a handover is kept as written; erasure (handover.md §7) may only write "[erased]" over who
-- took the goods and the document's last four characters, and clear the device's position and
-- the signature. What happened, when, how and its photos never change.
CREATE FUNCTION commerce_handovers_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'handovers are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - 'received_by' - 'collector_id_last4' - 'lat' - 'lng' - 'signature_media_id') IS DISTINCT FROM (to_jsonb(OLD) - 'received_by' - 'collector_id_last4' - 'lat' - 'lng' - 'signature_media_id')
    OR (NEW.received_by IS DISTINCT FROM OLD.received_by AND NEW.received_by IS DISTINCT FROM '[erased]')
    OR (NEW.collector_id_last4 IS DISTINCT FROM OLD.collector_id_last4 AND NEW.collector_id_last4 IS DISTINCT FROM '[erased]')
    OR (NEW.lat IS DISTINCT FROM OLD.lat AND NEW.lat IS NOT NULL)
    OR (NEW.lng IS DISTINCT FROM OLD.lng AND NEW.lng IS NOT NULL)
    OR (NEW.signature_media_id IS DISTINCT FROM OLD.signature_media_id AND NEW.signature_media_id IS NOT NULL) THEN
    RAISE EXCEPTION 'handovers are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_handovers_kept BEFORE UPDATE OR DELETE ON commerce_handovers
  FOR EACH ROW EXECUTE FUNCTION commerce_handovers_kept();
--> statement-breakpoint
-- H2: which handover a photo or signature proves never changes.
CREATE FUNCTION commerce_handover_media_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'handover proof is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_handover_media_kept BEFORE UPDATE OR DELETE ON commerce_handover_media
  FOR EACH ROW EXECUTE FUNCTION commerce_handover_media_kept();
