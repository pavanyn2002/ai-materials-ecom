CREATE TABLE "network_crew" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"trade" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"archived_at" timestamp with time zone,
	"archived_by" text,
	CONSTRAINT "network_crew_status_ck" CHECK ("network_crew"."status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "project_attendance" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"work_date" text NOT NULL,
	"crew_id" text NOT NULL,
	"checkin_id" text NOT NULL,
	CONSTRAINT "project_attendance_date_ck" CHECK ("project_attendance"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "project_checkins" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"client_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"work_date" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"recorded_by" text NOT NULL,
	"photo_id" text NOT NULL,
	"crew_ids" text[] NOT NULL,
	CONSTRAINT "project_checkins_date_ck" CHECK ("project_checkins"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "project_crew_days" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"work_date" text NOT NULL,
	"crew_id" text NOT NULL,
	"assigned_by" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_crew_days_date_ck" CHECK ("project_crew_days"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
CREATE TABLE "project_task_lists" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"template_id" text NOT NULL,
	"template_version" integer NOT NULL,
	"name" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"override_reason" text,
	"overridden_by" text,
	"overridden_at" timestamp with time zone,
	CONSTRAINT "project_task_lists_override_ck" CHECK (("project_task_lists"."overridden_at" is null) = ("project_task_lists"."override_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "project_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"list_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"required" boolean NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" text
);
--> statement-breakpoint
ALTER TABLE "network_crew" ADD CONSTRAINT "network_crew_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_attendance" ADD CONSTRAINT "project_attendance_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_attendance" ADD CONSTRAINT "project_attendance_checkin_id_project_checkins_id_fk" FOREIGN KEY ("checkin_id") REFERENCES "project_checkins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_checkins" ADD CONSTRAINT "project_checkins_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_crew_days" ADD CONSTRAINT "project_crew_days_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_task_lists" ADD CONSTRAINT "project_task_lists_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_task_lists" ADD CONSTRAINT "project_task_lists_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_list_id_project_task_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "project_task_lists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "network_crew_org_idx" ON "network_crew" USING btree ("org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_attendance_uq" ON "project_attendance" USING btree ("project_id","work_date","crew_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_checkins_client_uq" ON "project_checkins" USING btree ("org_id","client_id");--> statement-breakpoint
CREATE INDEX "project_checkins_project_idx" ON "project_checkins" USING btree ("project_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "project_crew_days_uq" ON "project_crew_days" USING btree ("project_id","work_date","crew_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_task_lists_milestone_uq" ON "project_task_lists" USING btree ("milestone_id");--> statement-breakpoint
CREATE INDEX "project_tasks_milestone_idx" ON "project_tasks" USING btree ("milestone_id","position");--> statement-breakpoint
-- A check-in and the attendance it made are kept as recorded (crew-attendance.md C3).
CREATE FUNCTION project_checkins_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'check-ins and attendance are kept as recorded (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_checkins_frozen BEFORE UPDATE ON project_checkins
  FOR EACH ROW EXECUTE FUNCTION project_checkins_frozen();
--> statement-breakpoint
CREATE TRIGGER project_attendance_frozen BEFORE UPDATE ON project_attendance
  FOR EACH ROW EXECUTE FUNCTION project_checkins_frozen();