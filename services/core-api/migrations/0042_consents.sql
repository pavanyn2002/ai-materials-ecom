CREATE TABLE "project_gallery_consents" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"notice_version" text NOT NULL,
	"given_at" timestamp with time zone NOT NULL,
	"withdrawn_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "contact_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "contact_notice_version" text;--> statement-breakpoint
ALTER TABLE "project_gallery_consents" ADD CONSTRAINT "project_gallery_consents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_gallery_consents_active_uq" ON "project_gallery_consents" USING btree ("project_id") WHERE "project_gallery_consents"."withdrawn_at" is null;