-- A project's internal owner (docs/design/projects.md §11; TP-13).
--
-- `project_owners`: the staff member accountable for a project after presales. At most one row
-- per project is current (`ended_at` null); naming someone else ends it and opens the next, and
-- ending it without a successor leaves the project unowned. Ended rows are the history. Projects
-- start with no owner: nothing is backfilled.
CREATE TABLE "project_owners" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"staff_user_id" text NOT NULL,
	"reason" text NOT NULL,
	"assigned_by" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" text,
	"end_reason" text,
	CONSTRAINT "project_owners_ck" CHECK (char_length("project_owners"."reason") between 3 and 500
        and ("project_owners"."ended_at" is null) = ("project_owners"."ended_by" is null)
        and ("project_owners"."ended_at" is null) = ("project_owners"."end_reason" is null)
        and ("project_owners"."end_reason" is null or char_length("project_owners"."end_reason") between 3 and 500)
        and ("project_owners"."ended_at" is null or "project_owners"."ended_at" >= "project_owners"."assigned_at"))
);
--> statement-breakpoint
ALTER TABLE "project_owners" ADD CONSTRAINT "project_owners_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_owners_current_uq" ON "project_owners" USING btree ("project_id") WHERE "project_owners"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "project_owners_project_idx" ON "project_owners" USING btree ("project_id","assigned_at");--> statement-breakpoint
CREATE INDEX "project_owners_staff_idx" ON "project_owners" USING btree ("staff_user_id","ended_at");
