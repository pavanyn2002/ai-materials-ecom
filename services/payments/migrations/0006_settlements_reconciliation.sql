CREATE TABLE "reconciliation_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"run_date" text NOT NULL,
	"ledger_funds_at_pa_paise" bigint NOT NULL,
	"pa_escrow_balance_paise" bigint,
	"trial_balance_paise" bigint NOT NULL,
	"breaks_found" integer NOT NULL,
	"started_by" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settlement_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"report_id" text NOT NULL,
	"line_type" text NOT NULL,
	"provider_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"fee_paise" bigint NOT NULL,
	"tax_paise" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"matched_record_type" text,
	"matched_record_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settlement_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"report_date" text NOT NULL,
	"line_count" integer NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reconciliation_breaks" ADD COLUMN "resolution_entry_id" text;--> statement-breakpoint
CREATE INDEX "reconciliation_runs_date_idx" ON "reconciliation_runs" USING btree ("run_date");--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_lines_ref_uq" ON "settlement_lines" USING btree ("line_type","provider_ref");--> statement-breakpoint
CREATE INDEX "settlement_lines_matched_idx" ON "settlement_lines" USING btree ("matched_record_type","matched_record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "settlement_reports_day_uq" ON "settlement_reports" USING btree ("provider","report_date");