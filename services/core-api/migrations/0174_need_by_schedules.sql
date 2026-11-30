-- Need-by schedules (docs/design/need-by.md; plan TD-23). Written by hand, as drizzle-kit
-- would write it; its snapshot follows 0172's (0173 is TD-03's: rebase this snapshot's prevId onto
-- 0173's when both land).
--
-- commerce_boq_schedules: a business's BOQ being scheduled (buyer_org_id, the business that owns
-- it), the city its goods go to (for each row's lead time from the buy box), and when the sweep
-- last judged it (checked_at; null after a change, so it is judged at once).
--
-- commerce_need_dates: per BOQ row, the date it is needed on site, the member responsible (the one
-- who set it), and the order-by date and working days last judged, to explain a later move.
--
-- commerce_schedule_changes: every need-by date a member set, moved or cleared (with a reason) and
-- every order-by date the sweep found moved (a lead time changed, a seller gone), with the working
-- days before and after. Append-only: a trigger refuses an update, and a deletion while its BOQ is
-- kept.
--
-- commerce_schedule_alerts: a row overdue, at risk or without a known lead time, raised to the
-- business once while it holds (one open alert per row and kind, a partial unique index), and
-- resolved with its reason when it ends or moves.
--
-- The settings commerce.schedule.* take their registry defaults (one working day each for
-- approval, unloading and inspection, three days' warning, alerts from 08:00 IST), so no config row
-- is seeded.
CREATE TABLE "commerce_boq_schedules" (
	"boq_id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"city" text NOT NULL,
	"version" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone,
	CONSTRAINT "commerce_boq_schedules_ck" CHECK (char_length("commerce_boq_schedules"."city") between 2 and 100 and "commerce_boq_schedules"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_need_dates" (
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"need_by" date NOT NULL,
	"purchaser_id" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	"planned_order_by" date,
	"planned_days" integer,
	CONSTRAINT "commerce_need_dates_boq_id_row_no_pk" PRIMARY KEY("boq_id","row_no"),
	CONSTRAINT "commerce_need_dates_ck" CHECK ("commerce_need_dates"."row_no" between 1 and 1000 and ("commerce_need_dates"."planned_order_by" is null) = ("commerce_need_dates"."planned_days" is null) and ("commerce_need_dates"."planned_days" is null or "commerce_need_dates"."planned_days" >= 0))
);
--> statement-breakpoint
CREATE TABLE "commerce_schedule_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"kind" text NOT NULL,
	"before" date,
	"after" date,
	"reason" text,
	"detail" jsonb,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_schedule_changes_ck" CHECK ("commerce_schedule_changes"."row_no" between 1 and 1000 and "commerce_schedule_changes"."kind" in ('need_by', 'order_by') and "commerce_schedule_changes"."before" is distinct from "commerce_schedule_changes"."after" and ("commerce_schedule_changes"."reason" is null or char_length("commerce_schedule_changes"."reason") between 1 and 300) and (("commerce_schedule_changes"."actor_type" = 'system') = ("commerce_schedule_changes"."actor_id" is null)))
);
--> statement-breakpoint
CREATE TABLE "commerce_schedule_alerts" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"kind" text NOT NULL,
	"need_by" date NOT NULL,
	"order_by" date,
	"raised_on" date NOT NULL,
	"raised_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	CONSTRAINT "commerce_schedule_alerts_ck" CHECK ("commerce_schedule_alerts"."row_no" between 1 and 1000 and "commerce_schedule_alerts"."kind" in ('overdue', 'at_risk', 'lead_time_unknown') and (("commerce_schedule_alerts"."kind" = 'lead_time_unknown') = ("commerce_schedule_alerts"."order_by" is null)) and (("commerce_schedule_alerts"."resolved_at" is null) = ("commerce_schedule_alerts"."resolution" is null)) and ("commerce_schedule_alerts"."resolution" is null or "commerce_schedule_alerts"."resolution" in ('ordered', 'changed', 'cleared', 'not_needed', 'discarded', 'site_closed')))
);
--> statement-breakpoint
ALTER TABLE "commerce_boq_schedules" ADD CONSTRAINT "commerce_boq_schedules_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_need_dates" ADD CONSTRAINT "commerce_need_dates_boq_id_commerce_boq_schedules_boq_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_schedules"("boq_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_schedule_changes" ADD CONSTRAINT "commerce_schedule_changes_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_schedule_alerts" ADD CONSTRAINT "commerce_schedule_alerts_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_boq_schedules_org_idx" ON "commerce_boq_schedules" USING btree ("buyer_org_id");--> statement-breakpoint
CREATE INDEX "commerce_boq_schedules_checked_idx" ON "commerce_boq_schedules" USING btree ("checked_at");--> statement-breakpoint
CREATE INDEX "commerce_schedule_changes_boq_idx" ON "commerce_schedule_changes" USING btree ("boq_id","changed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_schedule_alerts_open_uq" ON "commerce_schedule_alerts" USING btree ("boq_id","row_no","kind") WHERE "commerce_schedule_alerts"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "commerce_schedule_alerts_org_idx" ON "commerce_schedule_alerts" USING btree ("buyer_org_id","raised_at") WHERE "commerce_schedule_alerts"."resolved_at" is null;--> statement-breakpoint
-- TD-23: a schedule's history is kept as made. Its BOQ's deletion (erasure) cascades to it after
-- the BOQ row is gone, so only then may it go.
CREATE FUNCTION commerce_schedule_change_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM commerce_boq_imports b WHERE b.id = OLD.boq_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'a schedule''s changes are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_schedule_changes_kept BEFORE UPDATE OR DELETE ON commerce_schedule_changes
  FOR EACH ROW EXECUTE FUNCTION commerce_schedule_change_kept();
