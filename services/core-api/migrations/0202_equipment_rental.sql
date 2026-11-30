-- Equipment rental (docs/design/equipment-rental.md; TX-06).
--
-- rental_equipment: a machine for hire with its rates, deposit and handover modes.
-- rental_blocks: periods the owner takes units out of hire.
-- rental_bookings: a booking from request to settlement, with its frozen quote and its deposit.
-- rental_records: a booking's handover and return (one of each), with photos, hours and a claim.
-- rental_proof_media: a photo proves one record only.
-- rental_disputes: a renter's dispute of a damage claim and Ops' decision.
-- Written in drizzle-kit's format; snapshot chained on 0196's (the lane rechains it at the batch).
CREATE TABLE "rental_equipment" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_org_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"make_model" text,
	"city" text,
	"location_note" text,
	"units" integer NOT NULL,
	"rate_hour_paise" bigint,
	"rate_day_paise" bigint,
	"rate_month_paise" bigint,
	"deposit_paise" bigint,
	"operator_available" boolean NOT NULL,
	"operator_rate_day_paise" bigint,
	"self_pickup" boolean NOT NULL,
	"delivers" boolean NOT NULL,
	"transport_vehicle" text,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rental_equipment_ck" CHECK ("rental_equipment"."status" in ('draft', 'listed', 'paused', 'retired') and "rental_equipment"."units" between 1 and 10000 and char_length("rental_equipment"."title") between 1 and 120 and char_length("rental_equipment"."kind") between 1 and 40 and ("rental_equipment"."description" is null or char_length("rental_equipment"."description") <= 2000) and ("rental_equipment"."make_model" is null or char_length("rental_equipment"."make_model") <= 120) and ("rental_equipment"."city" is null or char_length("rental_equipment"."city") <= 80) and ("rental_equipment"."location_note" is null or char_length("rental_equipment"."location_note") <= 300) and ("rental_equipment"."rate_hour_paise" is null or "rental_equipment"."rate_hour_paise" > 0) and ("rental_equipment"."rate_day_paise" is null or "rental_equipment"."rate_day_paise" > 0) and ("rental_equipment"."rate_month_paise" is null or "rental_equipment"."rate_month_paise" > 0) and ("rental_equipment"."deposit_paise" is null or "rental_equipment"."deposit_paise" >= 0) and ("rental_equipment"."operator_rate_day_paise" is null or "rental_equipment"."operator_rate_day_paise" > 0) and ("rental_equipment"."operator_available" or "rental_equipment"."operator_rate_day_paise" is null) and ("rental_equipment"."self_pickup" or "rental_equipment"."delivers") and ("rental_equipment"."transport_vehicle" is null or "rental_equipment"."transport_vehicle" in ('two_wheeler', 'three_wheeler', 'mini_truck', 'pickup_truck', 'truck')) and ("rental_equipment"."status" <> 'listed' or "rental_equipment"."rate_hour_paise" is not null or "rental_equipment"."rate_day_paise" is not null or "rental_equipment"."rate_month_paise" is not null) and "rental_equipment"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "rental_blocks" (
	"id" text PRIMARY KEY NOT NULL,
	"equipment_id" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"units" integer NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rental_blocks_ck" CHECK ("rental_blocks"."ends_at" > "rental_blocks"."starts_at" and "rental_blocks"."units" between 1 and 10000 and char_length("rental_blocks"."reason") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "rental_bookings" (
	"id" text PRIMARY KEY NOT NULL,
	"equipment_id" text NOT NULL,
	"owner_org_id" text NOT NULL,
	"renter_user_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"billing_unit" text NOT NULL,
	"with_operator" boolean NOT NULL,
	"handover_mode" text NOT NULL,
	"site_address" text,
	"note" text,
	"quote" jsonb NOT NULL,
	"rent_paise" bigint NOT NULL,
	"operator_paise" bigint NOT NULL,
	"deposit_paise" bigint NOT NULL,
	"deposit_intent_id" text,
	"deposit_hold_id" text,
	"deposit_due_at" timestamp with time zone,
	"deposit_paid_at" timestamp with time zone,
	"deposit_refunded_paise" bigint NOT NULL,
	"deposit_retained_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"decline_reason" text,
	"cancelled_by" text,
	"cancel_reason" text,
	"requested_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rental_bookings_ck" CHECK ("rental_bookings"."status" in ('requested', 'awaiting_deposit', 'confirmed', 'on_hire', 'returned', 'disputed', 'settled', 'declined', 'cancelled', 'expired') and "rental_bookings"."billing_unit" in ('hour', 'day', 'month') and "rental_bookings"."handover_mode" in ('pickup', 'delivery') and "rental_bookings"."quantity" between 1 and 10000 and "rental_bookings"."ends_at" > "rental_bookings"."starts_at" and "rental_bookings"."rent_paise" >= 0 and "rental_bookings"."operator_paise" >= 0 and "rental_bookings"."deposit_paise" >= 0 and "rental_bookings"."deposit_refunded_paise" >= 0 and "rental_bookings"."deposit_retained_paise" >= 0 and "rental_bookings"."deposit_refunded_paise" + "rental_bookings"."deposit_retained_paise" <= "rental_bookings"."deposit_paise" and ("rental_bookings"."handover_mode" <> 'delivery' or "rental_bookings"."site_address" is not null) and ("rental_bookings"."site_address" is null or char_length("rental_bookings"."site_address") between 1 and 300) and ("rental_bookings"."note" is null or char_length("rental_bookings"."note") <= 500) and ("rental_bookings"."cancelled_by" is null or "rental_bookings"."cancelled_by" in ('renter', 'owner')) and ("rental_bookings"."status" <> 'settled' or "rental_bookings"."deposit_refunded_paise" + "rental_bookings"."deposit_retained_paise" = "rental_bookings"."deposit_paise") and "rental_bookings"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "rental_records" (
	"id" text PRIMARY KEY NOT NULL,
	"booking_id" text NOT NULL,
	"kind" text NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"condition" text NOT NULL,
	"hours_run" integer,
	"vehicle_class" text,
	"vehicle_last4" text,
	"note" text,
	"photo_media_ids" jsonb NOT NULL,
	"claim_paise" bigint,
	"claim_note" text,
	CONSTRAINT "rental_records_ck" CHECK ("rental_records"."kind" in ('handover', 'return') and "rental_records"."condition" in ('good', 'fair', 'damaged') and ("rental_records"."hours_run" is null or "rental_records"."hours_run" between 0 and 100000) and ("rental_records"."vehicle_last4" is null or char_length("rental_records"."vehicle_last4") between 1 and 4) and ("rental_records"."note" is null or char_length("rental_records"."note") <= 1000) and jsonb_typeof("rental_records"."photo_media_ids") = 'array' and jsonb_array_length("rental_records"."photo_media_ids") <= 10 and ("rental_records"."claim_paise" is null or ("rental_records"."kind" = 'return' and "rental_records"."claim_paise" > 0)) and ("rental_records"."claim_note" is null or char_length("rental_records"."claim_note") <= 1000))
);
--> statement-breakpoint
CREATE TABLE "rental_proof_media" (
	"media_id" text PRIMARY KEY NOT NULL,
	"record_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rental_disputes" (
	"id" text PRIMARY KEY NOT NULL,
	"booking_id" text NOT NULL,
	"owner_org_id" text NOT NULL,
	"reason" text NOT NULL,
	"raised_by" text NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"outcome" text,
	"retained_paise" bigint,
	"decision_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	CONSTRAINT "rental_disputes_ck" CHECK (char_length("rental_disputes"."reason") between 3 and 500 and ("rental_disputes"."outcome" is null or "rental_disputes"."outcome" in ('renter', 'owner', 'split')) and ("rental_disputes"."outcome" is null) = ("rental_disputes"."decided_at" is null) and ("rental_disputes"."outcome" is null) = ("rental_disputes"."retained_paise" is null) and ("rental_disputes"."outcome" is null) = ("rental_disputes"."decided_by" is null) and ("rental_disputes"."decision_note" is null or char_length("rental_disputes"."decision_note") <= 500))
);
--> statement-breakpoint
ALTER TABLE "rental_blocks" ADD CONSTRAINT "rental_blocks_equipment_id_rental_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "rental_equipment"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rental_bookings" ADD CONSTRAINT "rental_bookings_equipment_id_rental_equipment_id_fk" FOREIGN KEY ("equipment_id") REFERENCES "rental_equipment"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rental_records" ADD CONSTRAINT "rental_records_booking_id_rental_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "rental_bookings"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rental_proof_media" ADD CONSTRAINT "rental_proof_media_record_id_rental_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "rental_records"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "rental_disputes" ADD CONSTRAINT "rental_disputes_booking_id_rental_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "rental_bookings"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "rental_equipment_owner_idx" ON "rental_equipment" USING btree ("owner_org_id","status","created_at");
--> statement-breakpoint
CREATE INDEX "rental_equipment_browse_idx" ON "rental_equipment" USING btree ("status","kind","city");
--> statement-breakpoint
CREATE INDEX "rental_blocks_equipment_idx" ON "rental_blocks" USING btree ("equipment_id","starts_at");
--> statement-breakpoint
CREATE INDEX "rental_bookings_equipment_idx" ON "rental_bookings" USING btree ("equipment_id","status","starts_at");
--> statement-breakpoint
CREATE INDEX "rental_bookings_owner_idx" ON "rental_bookings" USING btree ("owner_org_id","status","requested_at");
--> statement-breakpoint
CREATE INDEX "rental_bookings_renter_idx" ON "rental_bookings" USING btree ("renter_user_id","requested_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "rental_records_booking_kind_uq" ON "rental_records" USING btree ("booking_id","kind");
--> statement-breakpoint
CREATE INDEX "rental_proof_media_record_idx" ON "rental_proof_media" USING btree ("record_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "rental_disputes_booking_uq" ON "rental_disputes" USING btree ("booking_id");
--> statement-breakpoint
CREATE INDEX "rental_disputes_open_idx" ON "rental_disputes" USING btree ("decided_at","raised_at");
