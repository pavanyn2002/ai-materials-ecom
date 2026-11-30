-- Stage templates (docs/design/adaptability.md §5.1, A3, D-ADAPT-7; R3-20).
--
-- 1. `projects.stage_template` and `quick_jobs.stage_template`: the `stage_template` item revision
--    (`{kind, key, itemId, revision}`) a project or quick job was requested under. Null is the
--    shipped template, today's flow, which every row made before this migration keeps.
-- 2. `project_stage_documents`: files a stage asks of the customer or the vendor, held against the
--    requirement's code and, on a milestone stage, the milestone; Ops accept or reject them.
-- 3. `project_stage_entries`: the stage a project or quick job was in, from when to when, with its
--    SLA's due time and when the sweep announced the breach (`projects.stage.sla_breached.v1`),
--    once. One open entry per subject.
-- Nothing here touches money: milestones, holds and their machines are as they were.
ALTER TABLE "projects" ADD COLUMN "stage_template" jsonb;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "stage_template" jsonb;--> statement-breakpoint
CREATE TABLE "project_stage_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"project_id" text,
	"quick_job_id" text,
	"milestone_id" text,
	"stage_code" text NOT NULL,
	"requirement_code" text NOT NULL,
	"template_item_id" text,
	"template_revision" integer,
	"media_id" text NOT NULL,
	"uploader_kind" text NOT NULL,
	"uploaded_by" text NOT NULL,
	"uploaded_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	CONSTRAINT "project_stage_documents_file_uq" UNIQUE NULLS NOT DISTINCT("project_id","quick_job_id","milestone_id","requirement_code","media_id"),
	CONSTRAINT "project_stage_documents_ck" CHECK (((("project_stage_documents"."project_id" is null) <> ("project_stage_documents"."quick_job_id" is null)))
        and "project_stage_documents"."subject_kind" in ('project', 'quick_job')
        and (("project_stage_documents"."subject_kind" = 'project') = ("project_stage_documents"."project_id" is not null))
        and ("project_stage_documents"."milestone_id" is null or "project_stage_documents"."project_id" is not null)
        and "project_stage_documents"."stage_code" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "project_stage_documents"."requirement_code" ~ '^[a-z][a-z0-9_]{1,39}$'
        and "project_stage_documents"."uploader_kind" in ('customer', 'vendor')
        and "project_stage_documents"."status" in ('uploaded', 'accepted', 'rejected')
        and (("project_stage_documents"."status" = 'uploaded') = ("project_stage_documents"."reviewed_at" is null))
        and (("project_stage_documents"."reviewed_by" is null) = ("project_stage_documents"."reviewed_at" is null))
        and ("project_stage_documents"."review_note" is null or char_length("project_stage_documents"."review_note") <= 500))
);
--> statement-breakpoint
CREATE TABLE "project_stage_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"project_id" text,
	"quick_job_id" text,
	"milestone_id" text,
	"stage_code" text NOT NULL,
	"state" text NOT NULL,
	"template_item_id" text,
	"template_revision" integer,
	"entered_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone,
	"exited_at" timestamp with time zone,
	"breached_at" timestamp with time zone,
	CONSTRAINT "project_stage_entries_ck" CHECK (((("project_stage_entries"."project_id" is null) <> ("project_stage_entries"."quick_job_id" is null)))
        and "project_stage_entries"."subject_kind" in ('project', 'quick_job')
        and (("project_stage_entries"."subject_kind" = 'project') = ("project_stage_entries"."project_id" is not null))
        and ("project_stage_entries"."milestone_id" is null or "project_stage_entries"."project_id" is not null)
        and "project_stage_entries"."stage_code" ~ '^[a-z][a-z0-9_]{1,39}$'
        and (("project_stage_entries"."template_item_id" is null) = ("project_stage_entries"."template_revision" is null))
        and ("project_stage_entries"."exited_at" is null or "project_stage_entries"."exited_at" >= "project_stage_entries"."entered_at")
        and ("project_stage_entries"."due_at" is null or "project_stage_entries"."due_at" > "project_stage_entries"."entered_at")
        and ("project_stage_entries"."breached_at" is null or "project_stage_entries"."due_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "project_stage_documents" ADD CONSTRAINT "project_stage_documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_documents" ADD CONSTRAINT "project_stage_documents_quick_job_id_quick_jobs_id_fk" FOREIGN KEY ("quick_job_id") REFERENCES "quick_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_documents" ADD CONSTRAINT "project_stage_documents_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_entries" ADD CONSTRAINT "project_stage_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_entries" ADD CONSTRAINT "project_stage_entries_quick_job_id_quick_jobs_id_fk" FOREIGN KEY ("quick_job_id") REFERENCES "quick_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_stage_entries" ADD CONSTRAINT "project_stage_entries_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_stage_documents_project_idx" ON "project_stage_documents" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_stage_documents_job_idx" ON "project_stage_documents" USING btree ("quick_job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_stage_entries_open_project_uq" ON "project_stage_entries" USING btree ("project_id") WHERE "project_stage_entries"."exited_at" is null and "project_stage_entries"."project_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_stage_entries_open_job_uq" ON "project_stage_entries" USING btree ("quick_job_id") WHERE "project_stage_entries"."exited_at" is null and "project_stage_entries"."quick_job_id" is not null;--> statement-breakpoint
CREATE INDEX "project_stage_entries_project_idx" ON "project_stage_entries" USING btree ("project_id","entered_at");--> statement-breakpoint
CREATE INDEX "project_stage_entries_job_idx" ON "project_stage_entries" USING btree ("quick_job_id","entered_at");--> statement-breakpoint
CREATE INDEX "project_stage_entries_due_idx" ON "project_stage_entries" USING btree ("due_at") WHERE "project_stage_entries"."exited_at" is null and "project_stage_entries"."breached_at" is null and "project_stage_entries"."due_at" is not null;
