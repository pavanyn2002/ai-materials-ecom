CREATE TABLE "project_holdbacks" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"milestone_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"status" text NOT NULL,
	"share_bps" integer NOT NULL,
	"months" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"intent_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"handover_at" timestamp with time zone,
	"ends_on" date,
	"deduction_status" text,
	"deduct_paise" bigint,
	"deduct_reason" text,
	"deduct_asked_by" text,
	"deduct_asked_at" timestamp with time zone,
	"deduct_decided_by" text,
	"deduct_decided_at" timestamp with time zone,
	"deduct_refunded_at" timestamp with time zone,
	"tried_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_holdbacks_status_ck" CHECK ("project_holdbacks"."status" in ('funding', 'held', 'deducting', 'releasing', 'released', 'refunding', 'refunded', 'void')),
	CONSTRAINT "project_holdbacks_money_ck" CHECK ("project_holdbacks"."share_bps" between 200 and 500 and "project_holdbacks"."months" between 6 and 12 and "project_holdbacks"."amount_paise" > 0 and "project_holdbacks"."taxable_paise" >= 0 and "project_holdbacks"."gst_paise" >= 0 and "project_holdbacks"."amount_paise" = "project_holdbacks"."taxable_paise" + "project_holdbacks"."gst_paise" and "project_holdbacks"."version" >= 1),
	CONSTRAINT "project_holdbacks_ends_ck" CHECK (("project_holdbacks"."handover_at" is null) = ("project_holdbacks"."ends_on" is null)),
	CONSTRAINT "project_holdbacks_deduction_ck" CHECK (("project_holdbacks"."deduction_status" is null and "project_holdbacks"."deduct_paise" is null and "project_holdbacks"."deduct_asked_by" is null) or ("project_holdbacks"."deduction_status" in ('pending', 'approved', 'declined') and "project_holdbacks"."deduct_paise" > 0 and "project_holdbacks"."deduct_paise" <= "project_holdbacks"."amount_paise" and char_length("project_holdbacks"."deduct_reason") between 10 and 1000 and "project_holdbacks"."deduct_asked_by" is not null and "project_holdbacks"."deduct_asked_at" is not null and ("project_holdbacks"."deduction_status" = 'pending') = ("project_holdbacks"."deduct_decided_by" is null) and ("project_holdbacks"."deduct_decided_by" is null or "project_holdbacks"."deduct_decided_by" <> "project_holdbacks"."deduct_asked_by")))
);
--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "holdback_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_holdbacks" ADD CONSTRAINT "project_holdbacks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_holdbacks" ADD CONSTRAINT "project_holdbacks_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "project_milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_holdbacks" ADD CONSTRAINT "project_holdbacks_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_holdbacks_milestone_uq" ON "project_holdbacks" USING btree ("milestone_id");--> statement-breakpoint
CREATE INDEX "project_holdbacks_project_idx" ON "project_holdbacks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_holdbacks_hold_idx" ON "project_holdbacks" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "project_holdbacks_due_idx" ON "project_holdbacks" USING btree ("status","ends_on");--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_holdback_ck" CHECK ("project_milestones"."holdback_paise" >= 0 and "project_milestones"."holdback_paise" < "project_milestones"."amount_paise" and ("project_milestones"."holdback_paise" = 0 or "project_milestones"."kind" = 'handover'));