CREATE TABLE "network_onboarding_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"phone_hash" text NOT NULL,
	"conversation_ref" text NOT NULL,
	"flow_ref" text,
	"display_name" text,
	"legal_name" text,
	"business_type" text NOT NULL,
	"gst_classification" text NOT NULL,
	"pan_enc" text,
	"gstin" text,
	"trades" text[] NOT NULL,
	"service_pincodes" text[] NOT NULL,
	"profession" text,
	"documents" jsonb NOT NULL,
	"token_hash" text,
	"token_expires_at" timestamp with time zone,
	"claimed_by" text,
	"claimed_at" timestamp with time zone,
	"applied_org_id" text,
	"applied_at" timestamp with time zone,
	"documents_assigned_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "property_type" text;--> statement-breakpoint
ALTER TABLE "crm_leads" ADD COLUMN "budget_band" text;--> statement-breakpoint
CREATE UNIQUE INDEX "network_onboarding_drafts_open_uq" ON "network_onboarding_drafts" USING btree ("kind","phone_hash") WHERE "network_onboarding_drafts"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "network_onboarding_drafts_token_uq" ON "network_onboarding_drafts" USING btree ("token_hash") WHERE "network_onboarding_drafts"."token_hash" is not null;--> statement-breakpoint
CREATE INDEX "network_onboarding_drafts_org_idx" ON "network_onboarding_drafts" USING btree ("applied_org_id");--> statement-breakpoint
CREATE INDEX "network_onboarding_drafts_expiry_idx" ON "network_onboarding_drafts" USING btree ("status","expires_at");