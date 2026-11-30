CREATE TABLE "provider_templates" (
	"id" text PRIMARY KEY NOT NULL,
	"template_key" text NOT NULL,
	"channel" text NOT NULL,
	"template_version" integer NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text NOT NULL,
	"body" text NOT NULL,
	"expressions" jsonb NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"submitted_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "provider_templates_version_uq" ON "provider_templates" USING btree ("template_key","channel","template_version","provider");--> statement-breakpoint
CREATE INDEX "provider_templates_ref_idx" ON "provider_templates" USING btree ("provider","provider_ref");