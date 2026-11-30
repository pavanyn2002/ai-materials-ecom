CREATE TABLE "project_inspections" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"booking_id" text,
	"checklist_key" text NOT NULL,
	"checklist_version" integer NOT NULL,
	"answers" jsonb NOT NULL,
	"complete" boolean NOT NULL,
	"problems" jsonb NOT NULL,
	"submitted_by" text NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"lead_id" text,
	"service_code" text NOT NULL,
	"path" text NOT NULL,
	"package_quote_id" text,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"request" jsonb NOT NULL,
	"photo_ids" text[] NOT NULL,
	"status" text NOT NULL,
	"cancel_reason" text,
	"vendor_org_id" text,
	"accepted_quote_id" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_inspections" ADD CONSTRAINT "project_inspections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_inspections_project_idx" ON "project_inspections" USING btree ("project_id","submitted_at");--> statement-breakpoint
CREATE INDEX "projects_customer_idx" ON "projects" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "projects_status_idx" ON "projects" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_package_quote_uq" ON "projects" USING btree ("package_quote_id") WHERE "projects"."package_quote_id" is not null and "projects"."status" <> 'cancelled';