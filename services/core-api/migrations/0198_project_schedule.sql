-- Project schedules and engineering records (docs/design/project-schedule.md; TX-03). Written by
-- hand, as drizzle-kit would write it; its snapshot follows 0196's (0197 is TD-25's: rebase this
-- snapshot's prevId onto the latest when they land together).
--
-- project_schedules: a contracted project's schedule (its start and version; the document is
-- replaced whole under the version). project_schedule_tasks: its tasks, with the site's progress.
-- project_schedule_links: finish-to-start dependencies with a wait in working days.
-- project_schedule_needs: the BOQ rows a task needs (Commerce's BOQ: only its id is kept).
-- project_schedule_baselines: the plan's dates frozen and numbered; append-only by trigger.
-- project_engineering_records: structural and site checks, inspections against drawings, quality
-- checks and snags, each signed off by a named engineer.
--
-- The settings projects.schedule.* and projects.engineering.* take their registry defaults (both
-- features off per business), so no config row is seeded.
CREATE TABLE "project_schedules" (
	"project_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"start_date" date NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_schedules_ck" CHECK ("project_schedules"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "project_schedule_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"code" text NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"duration_days" integer NOT NULL,
	"milestone_id" text,
	"not_before" date,
	"crew_size" integer,
	"note" text,
	"actual_start" date,
	"actual_finish" date,
	"percent_complete" integer DEFAULT 0 NOT NULL,
	"progress_by" text,
	"progress_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_schedule_tasks_ck" CHECK (char_length("project_schedule_tasks"."code") between 1 and 20 and char_length("project_schedule_tasks"."name") between 2 and 120 and "project_schedule_tasks"."duration_days" between 1 and 1000 and ("project_schedule_tasks"."crew_size" is null or "project_schedule_tasks"."crew_size" between 0 and 500) and ("project_schedule_tasks"."note" is null or char_length("project_schedule_tasks"."note") <= 300) and "project_schedule_tasks"."percent_complete" between 0 and 100 and ("project_schedule_tasks"."actual_finish" is null or ("project_schedule_tasks"."actual_start" is not null and "project_schedule_tasks"."actual_finish" >= "project_schedule_tasks"."actual_start")) and (("project_schedule_tasks"."actual_finish" is not null) = ("project_schedule_tasks"."percent_complete" = 100)) and ("project_schedule_tasks"."percent_complete" = 0 or "project_schedule_tasks"."actual_start" is not null))
);
--> statement-breakpoint
CREATE TABLE "project_schedule_links" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"predecessor_id" text NOT NULL,
	"successor_id" text NOT NULL,
	"lag_days" integer NOT NULL,
	CONSTRAINT "project_schedule_links_ck" CHECK ("project_schedule_links"."predecessor_id" <> "project_schedule_links"."successor_id" and "project_schedule_links"."lag_days" between 0 and 60)
);
--> statement-breakpoint
CREATE TABLE "project_schedule_needs" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	CONSTRAINT "project_schedule_needs_ck" CHECK ("project_schedule_needs"."row_no" between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "project_schedule_baselines" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"number" integer NOT NULL,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL,
	"reason" text,
	"start_date" date NOT NULL,
	"finish_date" date NOT NULL,
	"tasks" jsonb NOT NULL,
	CONSTRAINT "project_schedule_baselines_ck" CHECK ("project_schedule_baselines"."number" >= 1 and ("project_schedule_baselines"."reason" is null or char_length("project_schedule_baselines"."reason") between 1 and 300) and jsonb_typeof("project_schedule_baselines"."tasks") = 'array' and jsonb_array_length("project_schedule_baselines"."tasks") >= 1)
);
--> statement-breakpoint
CREATE TABLE "project_engineering_records" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"location" text,
	"drawing_ref" text,
	"severity" text,
	"task_id" text,
	"status" text NOT NULL,
	"result" text,
	"result_note" text,
	"result_by" text,
	"result_at" timestamp with time zone,
	"round" integer DEFAULT 1 NOT NULL,
	"signed_by" text,
	"signed_at" timestamp with time zone,
	"engineer_name" text,
	"engineer_registration" text,
	"signoff_note" text,
	"void_reason" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "project_engineering_records_ck" CHECK ("project_engineering_records"."kind" in ('structural_check', 'site_check', 'drawing_inspection', 'quality_check', 'snag') and "project_engineering_records"."status" in ('open', 'done', 'signed_off', 'void') and char_length("project_engineering_records"."title") between 3 and 120 and ("project_engineering_records"."detail" is null or char_length("project_engineering_records"."detail") <= 1000) and ("project_engineering_records"."location" is null or char_length("project_engineering_records"."location") <= 120) and ("project_engineering_records"."drawing_ref" is null or char_length("project_engineering_records"."drawing_ref") <= 80) and (("project_engineering_records"."kind" = 'snag') = ("project_engineering_records"."severity" is not null)) and ("project_engineering_records"."severity" is null or "project_engineering_records"."severity" in ('minor', 'major', 'critical')) and ("project_engineering_records"."result" is null or "project_engineering_records"."result" in ('pass', 'fail', 'fixed')) and "project_engineering_records"."round" >= 1 and "project_engineering_records"."version" >= 1),
	CONSTRAINT "project_engineering_records_steps_ck" CHECK (("project_engineering_records"."status" = 'void' or ("project_engineering_records"."status" = 'open') = ("project_engineering_records"."result" is null)) and (("project_engineering_records"."result_at" is null) = ("project_engineering_records"."result_by" is null)) and (("project_engineering_records"."status" = 'signed_off') = ("project_engineering_records"."signed_at" is not null)) and (("project_engineering_records"."signed_at" is null) = ("project_engineering_records"."signed_by" is null)) and (("project_engineering_records"."signed_at" is null) = ("project_engineering_records"."engineer_name" is null)) and ("project_engineering_records"."status" <> 'signed_off' or "project_engineering_records"."result" <> 'fail') and (("project_engineering_records"."status" = 'void') = ("project_engineering_records"."voided_at" is not null)) and (("project_engineering_records"."voided_at" is null) = ("project_engineering_records"."void_reason" is null)) and (("project_engineering_records"."voided_at" is null) = ("project_engineering_records"."voided_by" is null)))
);
--> statement-breakpoint
ALTER TABLE "project_schedules" ADD CONSTRAINT "project_schedules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_tasks" ADD CONSTRAINT "project_schedule_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_tasks" ADD CONSTRAINT "project_schedule_tasks_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_links" ADD CONSTRAINT "project_schedule_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_links" ADD CONSTRAINT "project_schedule_links_predecessor_id_project_schedule_tasks_id_fk" FOREIGN KEY ("predecessor_id") REFERENCES "project_schedule_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_links" ADD CONSTRAINT "project_schedule_links_successor_id_project_schedule_tasks_id_fk" FOREIGN KEY ("successor_id") REFERENCES "project_schedule_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_needs" ADD CONSTRAINT "project_schedule_needs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_needs" ADD CONSTRAINT "project_schedule_needs_task_id_project_schedule_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "project_schedule_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_schedule_baselines" ADD CONSTRAINT "project_schedule_baselines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_engineering_records" ADD CONSTRAINT "project_engineering_records_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_engineering_records" ADD CONSTRAINT "project_engineering_records_task_id_project_schedule_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "project_schedule_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_schedule_tasks_code_uq" ON "project_schedule_tasks" USING btree ("project_id","code");--> statement-breakpoint
CREATE INDEX "project_schedule_tasks_project_idx" ON "project_schedule_tasks" USING btree ("project_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "project_schedule_links_uq" ON "project_schedule_links" USING btree ("predecessor_id","successor_id");--> statement-breakpoint
CREATE INDEX "project_schedule_links_project_idx" ON "project_schedule_links" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_schedule_needs_uq" ON "project_schedule_needs" USING btree ("task_id","boq_id","row_no");--> statement-breakpoint
CREATE INDEX "project_schedule_needs_project_idx" ON "project_schedule_needs" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_schedule_baselines_uq" ON "project_schedule_baselines" USING btree ("project_id","number");--> statement-breakpoint
CREATE INDEX "project_engineering_records_project_idx" ON "project_engineering_records" USING btree ("project_id","status","created_at");--> statement-breakpoint
CREATE INDEX "project_engineering_records_task_idx" ON "project_engineering_records" USING btree ("task_id");--> statement-breakpoint
-- TX-03: a baseline is kept as made: no update, no deletion.
CREATE FUNCTION project_schedule_baseline_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a schedule''s baselines are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_schedule_baselines_kept BEFORE UPDATE OR DELETE ON project_schedule_baselines
  FOR EACH ROW EXECUTE FUNCTION project_schedule_baseline_kept();
--> statement-breakpoint
-- TX-03: a signed-off or voided record is final. Only its task link may be let go, when the task
-- leaves the plan (the foreign key's `set null`).
CREATE FUNCTION project_engineering_record_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status NOT IN ('signed_off', 'void') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.task_id IS NULL AND (to_jsonb(NEW) - 'task_id') = (to_jsonb(OLD) - 'task_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a % engineering record is final (% on %)', OLD.status, TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_engineering_records_kept BEFORE UPDATE OR DELETE ON project_engineering_records
  FOR EACH ROW EXECUTE FUNCTION project_engineering_record_kept();
