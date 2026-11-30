-- Worker wage payouts, slips and registrations (docs/design/wage-payouts.md; FN TP-04), generated
-- with db:generate; its snapshot follows 0213's (the coordinator re-chains it at batch time).
-- labour_profiles gains the payout's masked form and Payments' beneficiary id (the details are
-- Payments' alone, W2), the slip's language and channel, and the welfare-board and e-Shram
-- registrations as four characters and a date (W7). labour_wage_slips: one slip a line and
-- channel (W6), with its attempts so a failed one may be sent again (W8); never the phone or the
-- text. labour_advances and labour_advance_recoveries: advances against wages and what each wage
-- line took back of them; lines and runs gain advance_paise, their net less it (W5). The settings
-- labour.wage_payouts.enabled, labour.wage_slips.enabled and labour.advances.enabled take their
-- registry defaults (off).
CREATE TABLE "labour_wage_slips" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"line_id" text NOT NULL,
	"channel" text NOT NULL,
	"language" text NOT NULL,
	"status" text NOT NULL,
	"provider_ref" text,
	"sent_by" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "labour_wage_slips_ck" CHECK ("labour_wage_slips"."channel" in ('sms', 'whatsapp') and "labour_wage_slips"."language" in ('en', 'hi', 'kn') and "labour_wage_slips"."status" in ('sent', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "labour_profiles" DROP CONSTRAINT "labour_profiles_identity_ck";--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "payout_method" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "payout_masked" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "payout_ifsc" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "beneficiary_ref" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "language" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "slip_channel" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "welfare_state" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "welfare_last4" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "welfare_on" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "eshram_last4" text;--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD COLUMN "eshram_on" text;--> statement-breakpoint
CREATE UNIQUE INDEX "labour_wage_slips_line_uq" ON "labour_wage_slips" USING btree ("line_id","channel");--> statement-breakpoint
CREATE INDEX "labour_wage_slips_run_idx" ON "labour_wage_slips" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "labour_profiles" ADD CONSTRAINT "labour_profiles_identity_ck" CHECK (("labour_profiles"."payout_method" is null) = ("labour_profiles"."beneficiary_ref" is null) and ("labour_profiles"."payout_method" is null) = ("labour_profiles"."payout_masked" is null) and ("labour_profiles"."payout_method" is null or "labour_profiles"."payout_method" in ('upi', 'bank')) and ("labour_profiles"."payout_method" = 'bank') = ("labour_profiles"."payout_ifsc" is not null) and "labour_profiles"."language" in ('en', 'hi', 'kn') and "labour_profiles"."slip_channel" in ('sms', 'whatsapp', 'none') and ("labour_profiles"."welfare_last4" is null) = ("labour_profiles"."welfare_on" is null) and ("labour_profiles"."welfare_last4" is null) = ("labour_profiles"."welfare_state" is null) and ("labour_profiles"."welfare_last4" is null or "labour_profiles"."welfare_last4" ~ '^[A-Z0-9]{4}$') and ("labour_profiles"."eshram_last4" is null) = ("labour_profiles"."eshram_on" is null) and ("labour_profiles"."eshram_last4" is null or "labour_profiles"."eshram_last4" ~ '^[A-Z0-9]{4}$') and ("labour_profiles"."doc_type" is null) = ("labour_profiles"."doc_last4" is null) and ("labour_profiles"."doc_type" is null) = ("labour_profiles"."identity_checked_at" is null) and ("labour_profiles"."identity_checked_at" is null) = ("labour_profiles"."identity_checked_by" is null) and ("labour_profiles"."doc_type" is null or "labour_profiles"."doc_type" in ('aadhaar', 'pan', 'voter_id', 'driving_licence', 'passport')) and ("labour_profiles"."doc_last4" is null or "labour_profiles"."doc_last4" ~ '^[A-Z0-9]{4}$') and ("labour_profiles"."status" = 'active' or "labour_profiles"."doc_type" is null));--> statement-breakpoint
CREATE TABLE "labour_advance_recoveries" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"advance_id" text NOT NULL,
	"run_id" text NOT NULL,
	"line_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "labour_advance_recoveries_ck" CHECK ("labour_advance_recoveries"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "labour_advances" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"profile_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"recovered_paise" bigint DEFAULT 0 NOT NULL,
	"given_on" text NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "labour_advances_ck" CHECK ("labour_advances"."amount_paise" > 0 and "labour_advances"."recovered_paise" >= 0 and "labour_advances"."recovered_paise" <= "labour_advances"."amount_paise" and "labour_advances"."status" in ('open', 'recovered', 'cancelled') and ("labour_advances"."status" = 'recovered') = ("labour_advances"."recovered_paise" = "labour_advances"."amount_paise") and ("labour_advances"."status" = 'cancelled') = ("labour_advances"."cancelled_at" is not null) and ("labour_advances"."cancelled_at" is null) = ("labour_advances"."cancelled_by" is null) and ("labour_advances"."status" <> 'cancelled' or "labour_advances"."recovered_paise" = 0) and "labour_advances"."given_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "labour_wage_lines" DROP CONSTRAINT "labour_wage_lines_ck";--> statement-breakpoint
ALTER TABLE "labour_wage_runs" DROP CONSTRAINT "labour_wage_runs_ck";--> statement-breakpoint
ALTER TABLE "labour_wage_slips" DROP CONSTRAINT "labour_wage_slips_ck";--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD COLUMN "advance_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_wage_runs" ADD COLUMN "advance_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "labour_wage_slips" ADD COLUMN "attempts" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "labour_advance_recoveries_uq" ON "labour_advance_recoveries" USING btree ("advance_id","line_id");--> statement-breakpoint
CREATE INDEX "labour_advance_recoveries_run_idx" ON "labour_advance_recoveries" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "labour_advances_profile_idx" ON "labour_advances" USING btree ("org_id","profile_id","status");--> statement-breakpoint
ALTER TABLE "labour_wage_lines" ADD CONSTRAINT "labour_wage_lines_ck" CHECK ("labour_wage_lines"."days" >= 1 and "labour_wage_lines"."gross_paise" >= 0 and "labour_wage_lines"."advance_paise" >= 0 and "labour_wage_lines"."net_paise" >= 0 and "labour_wage_lines"."net_paise" = "labour_wage_lines"."gross_paise" - "labour_wage_lines"."employee_pf_paise" - "labour_wage_lines"."employee_esi_paise" - "labour_wage_lines"."advance_paise" and "labour_wage_lines"."payout_status" in ('pending', 'awaiting_payment', 'handed_off', 'paid', 'failed') and ("labour_wage_lines"."paid_at" is null) = ("labour_wage_lines"."paid_by" is null) and ("labour_wage_lines"."payout_status" = 'paid') = ("labour_wage_lines"."paid_at" is not null) and jsonb_typeof("labour_wage_lines"."day_detail") = 'array');--> statement-breakpoint
ALTER TABLE "labour_wage_runs" ADD CONSTRAINT "labour_wage_runs_ck" CHECK ("labour_wage_runs"."status" in ('draft', 'approved', 'paid', 'void') and ("labour_wage_runs"."payout_mode" is null or "labour_wage_runs"."payout_mode" in ('record', 'platform')) and "labour_wage_runs"."from_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_wage_runs"."to_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and "labour_wage_runs"."from_date" <= "labour_wage_runs"."to_date" and "labour_wage_runs"."gross_paise" >= 0 and "labour_wage_runs"."advance_paise" >= 0 and "labour_wage_runs"."net_paise" = "labour_wage_runs"."gross_paise" - "labour_wage_runs"."employee_pf_paise" - "labour_wage_runs"."employee_esi_paise" - "labour_wage_runs"."advance_paise" and ("labour_wage_runs"."approved_at" is null) = ("labour_wage_runs"."approved_by" is null) and ("labour_wage_runs"."status" in ('draft', 'void')) = ("labour_wage_runs"."approved_at" is null) and ("labour_wage_runs"."status" in ('draft', 'void')) = ("labour_wage_runs"."payout_mode" is null) and "labour_wage_runs"."version" >= 1);--> statement-breakpoint
ALTER TABLE "labour_wage_slips" ADD CONSTRAINT "labour_wage_slips_ck" CHECK ("labour_wage_slips"."channel" in ('sms', 'whatsapp') and "labour_wage_slips"."language" in ('en', 'hi', 'kn') and "labour_wage_slips"."status" in ('sent', 'failed') and "labour_wage_slips"."attempts" >= 1);