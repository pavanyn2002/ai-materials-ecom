CREATE TABLE "project_style_tags" (
	"project_id" text PRIMARY KEY NOT NULL,
	"vendor_org_id" text NOT NULL,
	"styles" text[] NOT NULL,
	"version" integer NOT NULL,
	"tagged_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_style_tags_ck" CHECK (cardinality("project_style_tags"."styles") between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "project_style_tags" ADD CONSTRAINT "project_style_tags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_style_tags_vendor_idx" ON "project_style_tags" USING btree ("vendor_org_id");