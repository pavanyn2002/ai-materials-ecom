-- Supplier fulfilment (docs/design/supplier-fulfilment.md; plan TD-09). Written by hand,
-- as drizzle-kit would write it.
--
-- commerce_site_facts: a site's own logistics (who unloads, the floor and lift, the largest
-- vehicle that reaches it, its delivery hours, instructions), by its address in Identity.
-- commerce_order_fulfilment: one seller order's freight as it was explained before payment and
-- the site's facts it was quoted for (frozen at placement), its packing, and a delay the supplier
-- reported (the promise itself is never moved).
-- commerce_order_extras: a charge asked for after placement, owed only once the buyer approves.
-- commerce_order_exceptions: an order's trouble with its accountable owner, next step, response
-- and resolve deadlines, escalation, the buyer's notice and its closure; one open per order and
-- kind (a partial unique index).
-- commerce_order_exception_actions: everything done to an exception, written once: a trigger
-- refuses any update or delete.
--
-- Settings commerce.site.*, commerce.freight.unloading.*, commerce.extras.* and
-- ops.exceptions.* are code defaults (fulfilment-settings.ts); no new permission, no config row,
-- no change to an existing table.
CREATE TABLE "commerce_order_exception_actions" (
	"exception_id" text NOT NULL,
	"seq" integer NOT NULL,
	"action" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"detail" jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_exception_actions_pk" PRIMARY KEY("exception_id","seq"),
	CONSTRAINT "commerce_order_exception_actions_ck" CHECK ("commerce_order_exception_actions"."action" in ('opened', 'assigned', 'reassigned', 'responded', 'escalated', 'buyer_notified', 'notice_failed', 'resolved') and "commerce_order_exception_actions"."actor_type" in ('user', 'staff', 'service', 'system') and ("commerce_order_exception_actions"."actor_type" = 'system') = ("commerce_order_exception_actions"."actor_id" is null) and "commerce_order_exception_actions"."seq" >= 1 and jsonb_typeof("commerce_order_exception_actions"."detail") = 'object')
);
--> statement-breakpoint
CREATE TABLE "commerce_order_exceptions" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"kind" text NOT NULL,
	"occurrence" integer NOT NULL,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"shipment_id" text,
	"note" text,
	"owner_id" text,
	"assigned_at" timestamp with time zone,
	"next_step" text NOT NULL,
	"next_step_note" text,
	"next_step_due" timestamp with time zone,
	"responded_at" timestamp with time zone,
	"respond_by" timestamp with time zone NOT NULL,
	"resolve_by" timestamp with time zone NOT NULL,
	"escalation_level" integer NOT NULL,
	"escalated_at" timestamp with time zone,
	"escalation_reason" text,
	"notice_event_id" text,
	"notice_failed_at" timestamp with time zone,
	"resolution" text,
	"evidence" text,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"opened_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_order_extras" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_extras_ck" CHECK ("commerce_order_extras"."kind" in ('unloading', 'waiting', 'redelivery', 'access', 'other') and "commerce_order_extras"."status" in ('proposed', 'approved', 'declined', 'withdrawn') and "commerce_order_extras"."amount_paise" between 1 and 100000000 and char_length("commerce_order_extras"."reason") between 3 and 500 and ("commerce_order_extras"."status" = 'proposed') = ("commerce_order_extras"."decided_at" is null) and ("commerce_order_extras"."decided_at" is null) = ("commerce_order_extras"."decided_by" is null) and ("commerce_order_extras"."decision_note" is null or char_length("commerce_order_extras"."decision_note") between 1 and 500))
);
--> statement-breakpoint
CREATE TABLE "commerce_order_fulfilment" (
	"order_id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"freight" jsonb NOT NULL,
	"site" jsonb,
	"packed_at" timestamp with time zone,
	"packed_by" text,
	"expected_date" date,
	"delay_reason" text,
	"delayed_at" timestamp with time zone,
	"delayed_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_fulfilment_ck" CHECK (jsonb_typeof("commerce_order_fulfilment"."freight") = 'object' and ("commerce_order_fulfilment"."site" is null or jsonb_typeof("commerce_order_fulfilment"."site") = 'object') and ("commerce_order_fulfilment"."packed_at" is null) = ("commerce_order_fulfilment"."packed_by" is null) and ("commerce_order_fulfilment"."expected_date" is null) = ("commerce_order_fulfilment"."delayed_at" is null) and ("commerce_order_fulfilment"."expected_date" is null) = ("commerce_order_fulfilment"."delay_reason" is null) and ("commerce_order_fulfilment"."delay_reason" is null or char_length("commerce_order_fulfilment"."delay_reason") between 3 and 500))
);
--> statement-breakpoint
CREATE TABLE "commerce_site_facts" (
	"address_id" text PRIMARY KEY NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"unloading_by" text NOT NULL,
	"floor" integer NOT NULL,
	"lift" text NOT NULL,
	"largest_vehicle" text NOT NULL,
	"hours_from" text,
	"hours_to" text,
	"instructions" text,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_site_facts_ck" CHECK ("commerce_site_facts"."owner_kind" in ('user', 'org') and "commerce_site_facts"."unloading_by" in ('buyer', 'supplier') and "commerce_site_facts"."lift" in ('none', 'passenger', 'goods') and "commerce_site_facts"."largest_vehicle" in ('two_wheeler', 'three_wheeler', 'mini_truck') and "commerce_site_facts"."floor" between -5 and 100 and ("commerce_site_facts"."hours_from" is null) = ("commerce_site_facts"."hours_to" is null) and ("commerce_site_facts"."hours_from" is null or ("commerce_site_facts"."hours_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_site_facts"."hours_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "commerce_site_facts"."hours_from" < "commerce_site_facts"."hours_to")) and ("commerce_site_facts"."instructions" is null or char_length("commerce_site_facts"."instructions") between 1 and 500) and "commerce_site_facts"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_order_exception_actions" ADD CONSTRAINT "commerce_order_exception_actions_exception_id_commerce_order_exceptions_id_fk" FOREIGN KEY ("exception_id") REFERENCES "commerce_order_exceptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_extras" ADD CONSTRAINT "commerce_order_extras_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_fulfilment" ADD CONSTRAINT "commerce_order_fulfilment_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_exceptions_occurrence_uq" ON "commerce_order_exceptions" USING btree ("order_id","kind","occurrence");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_exceptions_open_uq" ON "commerce_order_exceptions" USING btree ("order_id","kind") WHERE "commerce_order_exceptions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "commerce_order_exceptions_board_idx" ON "commerce_order_exceptions" USING btree ("status","escalation_level","respond_by");--> statement-breakpoint
CREATE INDEX "commerce_order_exceptions_owner_idx" ON "commerce_order_exceptions" USING btree ("owner_id","status");--> statement-breakpoint
CREATE INDEX "commerce_order_exceptions_seller_idx" ON "commerce_order_exceptions" USING btree ("seller_org_id","opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_exceptions_notice_uq" ON "commerce_order_exceptions" USING btree ("notice_event_id") WHERE "commerce_order_exceptions"."notice_event_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_order_extras_order_idx" ON "commerce_order_extras" USING btree ("order_id","proposed_at");--> statement-breakpoint
CREATE INDEX "commerce_order_fulfilment_seller_idx" ON "commerce_order_fulfilment" USING btree ("seller_org_id");--> statement-breakpoint
CREATE INDEX "commerce_site_facts_owner_idx" ON "commerce_site_facts" USING btree ("owner_kind","owner_id");--> statement-breakpoint
-- An exception's history is kept as written (0166's pattern).
CREATE FUNCTION commerce_order_exception_action_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an order exception''s history is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_order_exception_actions_kept BEFORE UPDATE OR DELETE ON commerce_order_exception_actions
  FOR EACH ROW EXECUTE FUNCTION commerce_order_exception_action_kept();
