CREATE TABLE "project_billing_charges" (
	"charge_id" text PRIMARY KEY NOT NULL,
	"billing_id" text NOT NULL,
	"subscription_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"charged_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_billing_charges_amount_ck" CHECK ("project_billing_charges"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "project_billings" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"vendor_org_id" text NOT NULL,
	"source" text NOT NULL,
	"level" text NOT NULL,
	"contract_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"cap_months" integer NOT NULL,
	"cap_paise" bigint NOT NULL,
	"pause_max_days" integer NOT NULL,
	"pause_min_days" integer NOT NULL,
	"paused_days" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"round_charges" integer NOT NULL,
	"payments_subscription_id" text,
	"past_subscription_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"auth_url" text,
	"starts_at" timestamp with time zone NOT NULL,
	"months_charged" integer DEFAULT 0 NOT NULL,
	"charged_paise" bigint DEFAULT 0 NOT NULL,
	"paused_until" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"stopped_at" timestamp with time zone,
	"accepted_by" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	CONSTRAINT "project_billings_status_ck" CHECK ("project_billings"."status" in ('starting', 'awaiting_mandate', 'active', 'halted', 'paused', 'closed')
        and "project_billings"."level" in ('standard', 'premium', 'directory')
        and "project_billings"."source" in ('vendor_brought', 'directory')
        and ("project_billings"."status" = 'closed') = ("project_billings"."closed_at" is not null)
        and ("project_billings"."close_reason" is null or "project_billings"."close_reason" in ('completed', 'cancelled', 'capped'))),
	CONSTRAINT "project_billings_amounts_ck" CHECK ("project_billings"."taxable_paise" > 0 and "project_billings"."gst_paise" >= 0
        and "project_billings"."total_paise" = "project_billings"."taxable_paise" + "project_billings"."gst_paise"
        and "project_billings"."cap_months" between 1 and 24
        and "project_billings"."cap_paise" = "project_billings"."taxable_paise" * "project_billings"."cap_months"
        and "project_billings"."charged_paise" >= 0 and "project_billings"."months_charged" >= 0
        and "project_billings"."paused_days" between 0 and "project_billings"."pause_max_days"
        and "project_billings"."round_charges" between 0 and "project_billings"."cap_months")
);
--> statement-breakpoint
ALTER TABLE "project_billing_charges" ADD CONSTRAINT "project_billing_charges_billing_id_project_billings_id_fk" FOREIGN KEY ("billing_id") REFERENCES "project_billings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_billings" ADD CONSTRAINT "project_billings_workspace_id_project_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "project_workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_billings" ADD CONSTRAINT "project_billings_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_billing_charges_billing_idx" ON "project_billing_charges" USING btree ("billing_id","charged_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_billings_workspace_uq" ON "project_billings" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_billings_subscription_uq" ON "project_billings" USING btree ("payments_subscription_id");--> statement-breakpoint
CREATE INDEX "project_billings_vendor_idx" ON "project_billings" USING btree ("vendor_org_id","status");--> statement-breakpoint
CREATE INDEX "project_billings_project_idx" ON "project_billings" USING btree ("project_id");