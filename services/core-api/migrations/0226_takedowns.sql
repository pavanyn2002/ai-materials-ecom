CREATE TABLE "takedown_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"reference" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"requester_name" text,
	"requester_contact" text,
	"details" text,
	"status" text NOT NULL,
	"breached_at" timestamp with time zone,
	"actioned_at" timestamp with time zone,
	"outcome" text,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by" text,
	"purged_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "takedown_orders_ck" CHECK ("takedown_orders"."kind" in ('court_order', 'government_order', 'individual_complaint')
        and "takedown_orders"."status" in ('open', 'actioned', 'closed')
        and ("takedown_orders"."outcome" is null or "takedown_orders"."outcome" in ('complied', 'declined'))
        and "takedown_orders"."due_at" > "takedown_orders"."received_at"
        and ("takedown_orders"."status" <> 'closed' or ("takedown_orders"."outcome" is not null and "takedown_orders"."reply" is not null and "takedown_orders"."replied_at" is not null))
        and ("takedown_orders"."purged_at" is not null or ("takedown_orders"."requester_name" is not null and "takedown_orders"."requester_contact" is not null))
        and char_length("takedown_orders"."source") <= 200 and char_length("takedown_orders"."reference") <= 100)
);
--> statement-breakpoint
CREATE TABLE "takedown_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"locator" text,
	"status" text NOT NULL,
	"acted_at" timestamp with time zone,
	"acted_by" text,
	"evidence" jsonb,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "takedown_targets_ck" CHECK ("takedown_targets"."kind" in ('review', 'portfolio_photo', 'gallery', 'listing', 'message')
        and "takedown_targets"."status" in ('pending', 'removed', 'not_found')
        and ("takedown_targets"."status" = 'pending') = ("takedown_targets"."acted_at" is null))
);
--> statement-breakpoint
ALTER TABLE "takedown_targets" ADD CONSTRAINT "takedown_targets_order_id_takedown_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "takedown_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "takedown_orders_queue_idx" ON "takedown_orders" USING btree ("status","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "takedown_targets_ref_uq" ON "takedown_targets" USING btree ("order_id","kind","ref");--> statement-breakpoint
-- The IT Rules 2021's clocks and the evidence's retention (intermediary-takedowns.md §7): statutory
-- keys have no silent default (configuration.md C6), so the shipped values are seeded here, in force
-- from the Rules' notification. An engineering reading: CA/lawyer to confirm every value.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG02001', 'takedowns.deadlines.order_hours', 'default', '36',
    '2021-02-25T00:00:00+05:30', 'active', 'two',
    'IT (Intermediary Guidelines and Digital Media Ethics Code) Rules 2021 r.3(1)(d): content removed or disabled within 36 hours of a court order or a government notice. Shipped default (FG-02); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG02002', 'takedowns.deadlines.complaint_hours', 'default', '24',
    '2021-02-25T00:00:00+05:30', 'active', 'two',
    'IT Rules 2021 r.3(2)(b): content exposing a person or impersonating them removed or disabled within 24 hours of their complaint. Shipped default (FG-02); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG02003', 'takedowns.evidence.retain_days', 'default', '180',
    '2021-02-25T00:00:00+05:30', 'active', 'two',
    'IT Rules 2021 r.3(1)(g): removed content and its records preserved for 180 days, or longer when a court or agency asks. Shipped default (FG-02); CA/lawyer to confirm.',
    NULL, 'system', now(), 'system', now());
