ALTER TABLE "project_checkins" ADD COLUMN "clock_offset_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_task_lists" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_checkins_photo_uq" ON "project_checkins" USING btree ("photo_id");--> statement-breakpoint
ALTER TABLE "network_crew" ADD CONSTRAINT "network_crew_archived_phone_ck" CHECK ("network_crew"."status" <> 'archived' or "network_crew"."phone" is null);--> statement-breakpoint
-- A list with a task done before this migration counts as started (crew-attendance.md C6).
UPDATE "project_task_lists" SET "started_at" = "created_at"
  WHERE "started_at" IS NULL
    AND EXISTS (SELECT 1 FROM "project_tasks" t WHERE t."list_id" = "project_task_lists"."id" AND t."done_at" IS NOT NULL);
--> statement-breakpoint
-- Check-ins and attendance are never deleted row by row either (C3). TRUNCATE stays possible:
-- test databases are reset with it, and it needs the table's owner.
CREATE TRIGGER project_checkins_no_delete BEFORE DELETE ON project_checkins
  FOR EACH ROW EXECUTE FUNCTION project_checkins_frozen();
--> statement-breakpoint
CREATE TRIGGER project_attendance_no_delete BEFORE DELETE ON project_attendance
  FOR EACH ROW EXECUTE FUNCTION project_checkins_frozen();