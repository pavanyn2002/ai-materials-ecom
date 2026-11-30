CREATE TABLE "party_fy_totals" (
	"party_ref" text NOT NULL,
	"financial_year" text NOT NULL,
	"gross_paise" bigint NOT NULL,
	"tds_paise" bigint NOT NULL,
	"tcs_paise" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "party_fy_totals_party_ref_financial_year_pk" PRIMARY KEY("party_ref","financial_year")
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" text PRIMARY KEY NOT NULL,
	"payee_ref" text NOT NULL,
	"payee_kind" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"provider" text NOT NULL,
	"provider_transfer_ref" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"failure_code" text,
	"instructed_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "payouts_provider_transfer_ref_unique" UNIQUE("provider_transfer_ref"),
	CONSTRAINT "payouts_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "payouts_amount_ck" CHECK (amount_paise > 0)
);
--> statement-breakpoint
CREATE TABLE "release_breakdowns" (
	"id" text PRIMARY KEY NOT NULL,
	"hold_id" text NOT NULL,
	"payee_ref" text NOT NULL,
	"lines" jsonb NOT NULL,
	"lines_hash" text NOT NULL,
	"entry_id" text NOT NULL,
	"submitted_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "release_breakdowns_hold_id_unique" UNIQUE("hold_id")
);
--> statement-breakpoint
CREATE TABLE "sub_merchants" (
	"party_ref" text PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"party_kind" text NOT NULL,
	"provider" text NOT NULL,
	"provider_account_ref" text NOT NULL,
	"status" text NOT NULL,
	"bank_last4" text NOT NULL,
	"gst_classification" text NOT NULL,
	"gstin" text,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sub_merchants_id_unique" UNIQUE("id"),
	CONSTRAINT "sub_merchants_provider_account_ref_unique" UNIQUE("provider_account_ref")
);
--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "scheduled_breakdown" jsonb;--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "auto_release_error" text;--> statement-breakpoint
CREATE INDEX "payouts_hold_idx" ON "payouts" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "payouts_status_idx" ON "payouts" USING btree ("status","created_at");