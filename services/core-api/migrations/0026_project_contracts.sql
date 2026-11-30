CREATE TABLE "project_contracts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"version" integer NOT NULL,
	"vendor_org_id" text NOT NULL,
	"quote_id" text,
	"package_quote_id" text,
	"document" jsonb NOT NULL,
	"contract_value_paise" bigint NOT NULL,
	"pdf_media_id" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_contracts" ADD CONSTRAINT "project_contracts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_contracts_version_uq" ON "project_contracts" USING btree ("project_id","version");