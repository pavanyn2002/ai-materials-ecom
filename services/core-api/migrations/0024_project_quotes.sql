CREATE TABLE "project_quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"version" integer NOT NULL,
	"template_id" text NOT NULL,
	"template_version" integer NOT NULL,
	"document" jsonb NOT NULL,
	"total_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"sent_by" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_shortlist" (
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"rank" integer NOT NULL,
	"facts" jsonb NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"decided_by" text,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_shortlist_project_id_vendor_org_id_pk" PRIMARY KEY("project_id","vendor_org_id")
);
--> statement-breakpoint
ALTER TABLE "project_quotes" ADD CONSTRAINT "project_quotes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_shortlist" ADD CONSTRAINT "project_shortlist_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_quotes_version_uq" ON "project_quotes" USING btree ("project_id","vendor_org_id","version");--> statement-breakpoint
CREATE INDEX "project_shortlist_vendor_idx" ON "project_shortlist" USING btree ("vendor_org_id","status");