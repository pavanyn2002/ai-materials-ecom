-- Enquiry → visit → booking (docs/design/adaptability.md §5.2, D-ADAPT-8, D40; R3-22).
--
-- 1. `enquiry_offerings`: partners' offerings on an `enquiry_line` item (property sales, rentals,
--    venues and events), `draft → published → archived`, with their custom fields (§6.1).
-- 2. `enquiries`: a customer's enquiry about an offering, linked to their CRM lead, on the fixed
--    machine `new → contacted → visit_scheduled → visited → booking_requested → booked → closed`
--    (`lost`, `cancelled`), with the line revision it was made under and its custom fields.
-- 3. `enquiry_bookings`: an enquiry's booking with its money mode (`none`, `partner_link`, `hold`),
--    amount and cancellation rule pinned; money moves only at Payments (holds with purpose
--    `enquiry_booking`, payment links), these columns mirror where it is. One in play per enquiry.
-- 4. Scheduling's bookings take the new type `viewing` (an enquiry's visit on the partner's hours).
-- No line is active: lines are definition items Ops add. Nothing here touches another table's rows.
CREATE TABLE "enquiry_offerings" (
	"id" text PRIMARY KEY NOT NULL,
	"partner_org_id" text NOT NULL,
	"line_code" text NOT NULL,
	"service_code" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"city" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text NOT NULL,
	"price_paise" bigint,
	"photos" text[] DEFAULT '{}'::text[] NOT NULL,
	"documents" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"archived_by" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "enquiry_offerings_custom_ck" CHECK (jsonb_typeof("enquiry_offerings"."custom") = 'object' and octet_length("enquiry_offerings"."custom"::text) <= 131072),
	CONSTRAINT "enquiry_offerings_ck" CHECK ("enquiry_offerings"."status" in ('draft', 'published', 'archived')
        and "enquiry_offerings"."line_code" ~ '^[a-z][a-z0-9_]{1,39}$'
        and ("enquiry_offerings"."price_paise" is null or "enquiry_offerings"."price_paise" > 0)
        and cardinality("enquiry_offerings"."photos") <= 12
        and jsonb_typeof("enquiry_offerings"."documents") = 'object'
        and char_length("enquiry_offerings"."title") between 1 and 120
        and char_length("enquiry_offerings"."summary") <= 2000
        and "enquiry_offerings"."pincode" ~ '^[1-9][0-9]{5}$'
        and "enquiry_offerings"."state_code" ~ '^[A-Z]{2}$'
        and ("enquiry_offerings"."status" <> 'published' or "enquiry_offerings"."published_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "enquiries" (
	"id" text PRIMARY KEY NOT NULL,
	"line_code" text NOT NULL,
	"line_ref" jsonb NOT NULL,
	"offering_id" text NOT NULL,
	"partner_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"lead_id" text,
	"service_code" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"status" text NOT NULL,
	"message" text,
	"visit_booking_id" text,
	"visit_starts_at" timestamp with time zone,
	"visited_at" timestamp with time zone,
	"end_reason" text,
	"ended_by" text,
	"closed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"custom" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "enquiries_custom_ck" CHECK (jsonb_typeof("enquiries"."custom") = 'object' and octet_length("enquiries"."custom"::text) <= 131072),
	CONSTRAINT "enquiries_ck" CHECK ("enquiries"."status" in ('new', 'contacted', 'visit_scheduled', 'visited', 'booking_requested', 'booked', 'closed', 'lost', 'cancelled')
        and ("enquiries"."message" is null or char_length("enquiries"."message") <= 2000)
        and ("enquiries"."end_reason" is null or char_length("enquiries"."end_reason") <= 500)
        and ("enquiries"."ended_by" is null or "enquiries"."ended_by" in ('customer', 'partner', 'staff', 'system'))
        and ("enquiries"."status" <> 'visit_scheduled' or "enquiries"."visit_booking_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "enquiry_bookings" (
	"id" text PRIMARY KEY NOT NULL,
	"enquiry_id" text NOT NULL,
	"money" text NOT NULL,
	"status" text NOT NULL,
	"amount_paise" bigint,
	"event_at" timestamp with time zone,
	"cancellation" jsonb NOT NULL,
	"release_after_hours" integer NOT NULL,
	"requested_from" text NOT NULL,
	"requested_by" text NOT NULL,
	"intent_id" text,
	"link_id" text,
	"pay_url" text,
	"checkout" jsonb,
	"hold_id" text,
	"held_at" timestamp with time zone,
	"release_after" timestamp with time zone,
	"refund_paise" bigint,
	"refunded_paise" bigint DEFAULT 0 NOT NULL,
	"release_breakdown" jsonb,
	"money_error" text,
	"released_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "enquiry_bookings_ck" CHECK ("enquiry_bookings"."money" in ('none', 'partner_link', 'hold')
        and "enquiry_bookings"."status" in ('recorded', 'opening', 'awaiting_payment', 'held', 'refund_due', 'refunding', 'released', 'refunded', 'void')
        and ("enquiry_bookings"."money" = 'none') = ("enquiry_bookings"."amount_paise" is null)
        and ("enquiry_bookings"."money" <> 'none' or "enquiry_bookings"."status" in ('recorded', 'void'))
        and ("enquiry_bookings"."money" = 'none' or "enquiry_bookings"."status" <> 'recorded')
        and ("enquiry_bookings"."amount_paise" is null or "enquiry_bookings"."amount_paise" > 0)
        and ("enquiry_bookings"."refund_paise" is null or "enquiry_bookings"."refund_paise" between 0 and "enquiry_bookings"."amount_paise")
        and "enquiry_bookings"."refunded_paise" >= 0
        and ("enquiry_bookings"."amount_paise" is null or "enquiry_bookings"."refunded_paise" <= "enquiry_bookings"."amount_paise")
        and ("enquiry_bookings"."status" not in ('held', 'refund_due', 'refunding', 'released') or "enquiry_bookings"."hold_id" is not null)
        and "enquiry_bookings"."release_after_hours" between 0 and 720)
);
--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_offering_id_enquiry_offerings_id_fk" FOREIGN KEY ("offering_id") REFERENCES "enquiry_offerings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry_bookings" ADD CONSTRAINT "enquiry_bookings_enquiry_id_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "enquiries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "enquiry_offerings_line_idx" ON "enquiry_offerings" USING btree ("line_code","status","city");--> statement-breakpoint
CREATE INDEX "enquiry_offerings_partner_idx" ON "enquiry_offerings" USING btree ("partner_org_id","status");--> statement-breakpoint
CREATE INDEX "enquiry_offerings_custom_gin" ON "enquiry_offerings" USING gin ("custom");--> statement-breakpoint
CREATE INDEX "enquiries_customer_idx" ON "enquiries" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "enquiries_partner_idx" ON "enquiries" USING btree ("partner_org_id","status");--> statement-breakpoint
CREATE INDEX "enquiries_queue_idx" ON "enquiries" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "enquiries_offering_idx" ON "enquiries" USING btree ("offering_id");--> statement-breakpoint
CREATE INDEX "enquiries_custom_gin" ON "enquiries" USING gin ("custom");--> statement-breakpoint
CREATE UNIQUE INDEX "enquiry_bookings_live_uq" ON "enquiry_bookings" USING btree ("enquiry_id") WHERE "enquiry_bookings"."status" in ('recorded', 'opening', 'awaiting_payment', 'held');--> statement-breakpoint
CREATE INDEX "enquiry_bookings_due_idx" ON "enquiry_bookings" USING btree ("status","release_after");--> statement-breakpoint
CREATE INDEX "enquiry_bookings_hold_idx" ON "enquiry_bookings" USING btree ("hold_id");--> statement-breakpoint
ALTER TABLE "scheduling_bookings" DROP CONSTRAINT "scheduling_bookings_ck";--> statement-breakpoint
ALTER TABLE "scheduling_bookings" ADD CONSTRAINT "scheduling_bookings_ck" CHECK (
  status IN ('confirmed', 'rescheduled', 'cancelled', 'completed', 'no_show')
  AND type IN ('consult', 'site_visit', 'quick_job', 'viewing')
  AND subject_kind IN ('user', 'org')
  AND starts_at < ends_at
  AND blocked_from <= starts_at
  AND blocked_until >= ends_at
);
