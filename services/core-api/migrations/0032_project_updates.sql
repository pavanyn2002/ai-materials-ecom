CREATE TABLE "project_digests" (
	"project_id" text NOT NULL,
	"digest_date" text NOT NULL,
	"update_count" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_digests_project_id_digest_date_pk" PRIMARY KEY("project_id","digest_date")
);
--> statement-breakpoint
CREATE TABLE "project_updates" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"client_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"work_date" text NOT NULL,
	"milestone_id" text,
	"notes" text NOT NULL,
	"progress_pct" integer NOT NULL,
	"photo_ids" text[] NOT NULL,
	"issues" jsonb NOT NULL,
	"materials" jsonb NOT NULL,
	"posted_by" text NOT NULL,
	"captured_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_updates_ck" CHECK ("project_updates"."progress_pct" between 0 and 100 and "project_updates"."work_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "project_digests" ADD CONSTRAINT "project_digests_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_updates" ADD CONSTRAINT "project_updates_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_updates_client_uq" ON "project_updates" USING btree ("vendor_org_id","client_id");--> statement-breakpoint
CREATE INDEX "project_updates_project_idx" ON "project_updates" USING btree ("project_id","created_at");--> statement-breakpoint
-- Daily updates are the site diary (docs/design/project-home.md H1): kept as posted.
CREATE FUNCTION project_update_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'daily updates are kept as posted (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_updates_frozen BEFORE UPDATE OR DELETE ON project_updates
  FOR EACH ROW EXECUTE FUNCTION project_update_frozen();
--> statement-breakpoint
ALTER TABLE project_updates ADD CONSTRAINT project_updates_size_ck CHECK (
  cardinality(photo_ids) <= 10
  AND jsonb_array_length(issues) <= 5
  AND jsonb_array_length(materials) <= 30
  AND char_length(notes) <= 4000
);
--> statement-breakpoint
ALTER TABLE project_digests ADD CONSTRAINT project_digests_ck CHECK (
  update_count > 0 AND digest_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
);
