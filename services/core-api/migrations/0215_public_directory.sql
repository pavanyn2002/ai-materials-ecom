CREATE TABLE "network_directory_enquiries" (
	"id" text PRIMARY KEY NOT NULL,
	"vendor_org_id" text NOT NULL,
	"status" text NOT NULL,
	"name" text NOT NULL,
	"phone_enc" text NOT NULL,
	"phone_hash" text NOT NULL,
	"phone_hint" text NOT NULL,
	"email_enc" text,
	"service_code" text,
	"pincode" text,
	"message" text,
	"contact_consent_at" timestamp with time zone NOT NULL,
	"contact_notice_version" text NOT NULL,
	"workspace_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "network_directory_enquiries_status_ck" CHECK ("network_directory_enquiries"."status" in ('new', 'contacted', 'converted', 'closed')),
	CONSTRAINT "network_directory_enquiries_converted_ck" CHECK (("network_directory_enquiries"."status" = 'converted') = ("network_directory_enquiries"."workspace_id" is not null)),
	CONSTRAINT "network_directory_enquiries_name_ck" CHECK (char_length("network_directory_enquiries"."name") between 2 and 120),
	CONSTRAINT "network_directory_enquiries_message_ck" CHECK ("network_directory_enquiries"."message" is null or char_length("network_directory_enquiries"."message") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_source_ck";--> statement-breakpoint
ALTER TABLE "project_workspaces" ADD COLUMN "source" text DEFAULT 'vendor_brought' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_workspaces" ADD COLUMN "directory_enquiry_id" text;--> statement-breakpoint
CREATE INDEX "network_directory_enquiries_vendor_idx" ON "network_directory_enquiries" USING btree ("vendor_org_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "network_directory_enquiries_open_uq" ON "network_directory_enquiries" USING btree ("vendor_org_id","phone_hash") WHERE "network_directory_enquiries"."status" in ('new', 'contacted');--> statement-breakpoint
CREATE UNIQUE INDEX "project_workspaces_enquiry_uq" ON "project_workspaces" USING btree ("directory_enquiry_id") WHERE "project_workspaces"."status" <> 'withdrawn';--> statement-breakpoint
ALTER TABLE "project_workspaces" ADD CONSTRAINT "project_workspaces_source_ck" CHECK ("project_workspaces"."source" in ('vendor_brought', 'directory')
        and ("project_workspaces"."source" = 'directory') = ("project_workspaces"."directory_enquiry_id" is not null));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_source_ck" CHECK ("projects"."source" in ('operator', 'vendor_brought', 'directory'));