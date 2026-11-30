-- Workers' wage payouts (docs/design/wage-payouts.md; FN TP-04), generated with db:generate.
-- wage_beneficiaries: a worker's UPI id or account number sealed with PAYMENTS_DATA_KEY, a mask,
-- one active a worker (W2). wage_payouts: one payout a wage line, ever (W3), from the business's
-- own payout account at the provider; no ledger posting (not platform money, D2).
CREATE TABLE "wage_beneficiaries" (
	"id" text PRIMARY KEY NOT NULL,
	"payer_ref" text NOT NULL,
	"worker_ref" text NOT NULL,
	"method" text NOT NULL,
	"details_enc" text NOT NULL,
	"ifsc" text,
	"masked" text NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text NOT NULL,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "wage_beneficiaries_ck" CHECK ("wage_beneficiaries"."method" in ('upi', 'bank') and "wage_beneficiaries"."status" in ('active', 'replaced') and ("wage_beneficiaries"."method" = 'bank') = ("wage_beneficiaries"."ifsc" is not null))
);
--> statement-breakpoint
CREATE TABLE "wage_payouts" (
	"id" text PRIMARY KEY NOT NULL,
	"payer_ref" text NOT NULL,
	"run_ref" text NOT NULL,
	"line_ref" text NOT NULL,
	"beneficiary_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text,
	"failure_code" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "wage_payouts_ck" CHECK ("wage_payouts"."amount_paise" > 0 and "wage_payouts"."status" in ('processing', 'paid', 'failed') and ("wage_payouts"."status" = 'failed') = ("wage_payouts"."failure_code" is not null))
);
--> statement-breakpoint
ALTER TABLE "wage_payouts" ADD CONSTRAINT "wage_payouts_beneficiary_id_wage_beneficiaries_id_fk" FOREIGN KEY ("beneficiary_id") REFERENCES "wage_beneficiaries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wage_beneficiaries_active_uq" ON "wage_beneficiaries" USING btree ("payer_ref","worker_ref") WHERE "wage_beneficiaries"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "wage_payouts_line_uq" ON "wage_payouts" USING btree ("line_ref");--> statement-breakpoint
CREATE INDEX "wage_payouts_run_idx" ON "wage_payouts" USING btree ("payer_ref","run_ref");