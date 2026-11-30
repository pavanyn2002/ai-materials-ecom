CREATE TABLE "background_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"subject_user_id" text NOT NULL,
	"notice_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"consent_withdrawn_at" timestamp with time zone,
	"provider" text NOT NULL,
	"provider_ref" text,
	"status" text NOT NULL,
	"findings" text,
	"review_outcome" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"completed_at" timestamp with time zone,
	"valid_until" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "network_parties" (
	"org_id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"legal_name" text NOT NULL,
	"business_type" text NOT NULL,
	"pan" text NOT NULL,
	"pan_verified_at" timestamp with time zone,
	"pan_name_match" boolean,
	"gst_classification" text NOT NULL,
	"gstin" text,
	"gstin_verified_at" timestamp with time zone,
	"gst_state_code" text,
	"turnover_declared_fy" text,
	"supplies_materials" boolean NOT NULL,
	"trades" text[] NOT NULL,
	"service_pincodes" text[] NOT NULL,
	"max_concurrent_jobs" integer,
	"status_note" text,
	"verified_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_parties_unregistered_ck" CHECK ("network_parties"."gst_classification" = 'registered' or ("network_parties"."kind" = 'vendor' and "network_parties"."gstin" is null and not "network_parties"."supplies_materials"))
);
--> statement-breakpoint
ALTER TABLE "background_checks" ADD CONSTRAINT "background_checks_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "background_checks_org_idx" ON "background_checks" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "background_checks_open_idx" ON "background_checks" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "background_checks_one_open_uq" ON "background_checks" USING btree ("org_id") WHERE "background_checks"."status" in ('requested', 'pending');--> statement-breakpoint
CREATE INDEX "network_parties_queue_idx" ON "network_parties" USING btree ("status","kind","updated_at");