CREATE TABLE "project_dispute_assessments" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"status" text NOT NULL,
	"assessor_name" text NOT NULL,
	"scope" text NOT NULL,
	"visit_on" date,
	"fee_paise" bigint NOT NULL,
	"ordered_by" text NOT NULL,
	"ordered_at" timestamp with time zone NOT NULL,
	"findings" text,
	"at_fault" text,
	"vendor_fee_paise" bigint,
	"customer_fee_paise" bigint,
	"photo_ids" jsonb,
	"reported_by" text,
	"reported_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_dispute_assessments_status_ck" CHECK ("project_dispute_assessments"."status" in ('ordered', 'reported', 'cancelled')),
	CONSTRAINT "project_dispute_assessments_fee_ck" CHECK ("project_dispute_assessments"."fee_paise" >= 0 and char_length("project_dispute_assessments"."assessor_name") between 2 and 120 and char_length("project_dispute_assessments"."scope") between 1 and 1000 and "project_dispute_assessments"."version" >= 1),
	CONSTRAINT "project_dispute_assessments_report_ck" CHECK (("project_dispute_assessments"."status" = 'reported') = ("project_dispute_assessments"."reported_at" is not null) and ("project_dispute_assessments"."status" <> 'reported' or ("project_dispute_assessments"."findings" is not null and char_length("project_dispute_assessments"."findings") between 1 and 4000 and "project_dispute_assessments"."at_fault" in ('vendor', 'customer', 'shared', 'neither') and "project_dispute_assessments"."vendor_fee_paise" >= 0 and "project_dispute_assessments"."customer_fee_paise" >= 0 and "project_dispute_assessments"."vendor_fee_paise" + "project_dispute_assessments"."customer_fee_paise" <= "project_dispute_assessments"."fee_paise" and "project_dispute_assessments"."reported_by" is not null and "project_dispute_assessments"."photo_ids" is not null))),
	CONSTRAINT "project_dispute_assessments_cancel_ck" CHECK (("project_dispute_assessments"."status" = 'cancelled') = ("project_dispute_assessments"."cancelled_at" is not null) and ("project_dispute_assessments"."status" <> 'cancelled' or ("project_dispute_assessments"."cancel_reason" is not null and "project_dispute_assessments"."cancelled_by" is not null)))
);
--> statement-breakpoint
ALTER TABLE "project_dispute_assessments" ADD CONSTRAINT "project_dispute_assessments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_dispute_assessments" ADD CONSTRAINT "project_dispute_assessments_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_dispute_assessments_open_uq" ON "project_dispute_assessments" USING btree ("milestone_id") WHERE "project_dispute_assessments"."status" = 'ordered';--> statement-breakpoint
CREATE INDEX "project_dispute_assessments_project_idx" ON "project_dispute_assessments" USING btree ("project_id","ordered_at");