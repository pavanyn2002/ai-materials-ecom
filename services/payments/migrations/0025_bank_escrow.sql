CREATE TABLE "escrow_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"project_ref" text NOT NULL,
	"customer_ref" text NOT NULL,
	"vendor_ref" text NOT NULL,
	"provider" text NOT NULL,
	"provider_account_ref" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "escrow_accounts_project_ref_unique" UNIQUE("project_ref"),
	CONSTRAINT "escrow_accounts_provider_account_ref_unique" UNIQUE("provider_account_ref")
);
--> statement-breakpoint
CREATE TABLE "escrow_credits" (
	"id" text PRIMARY KEY NOT NULL,
	"intent_id" text NOT NULL,
	"provider_credit_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"applied_paise" bigint DEFAULT 0 NOT NULL,
	"entry_id" text NOT NULL,
	"credited_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "escrow_credits_provider_credit_ref_unique" UNIQUE("provider_credit_ref"),
	CONSTRAINT "escrow_credits_ck" CHECK ("escrow_credits"."amount_paise" > 0 and "escrow_credits"."applied_paise" >= 0 and "escrow_credits"."applied_paise" <= "escrow_credits"."amount_paise")
);
--> statement-breakpoint
CREATE TABLE "escrow_deposits" (
	"intent_id" text PRIMARY KEY NOT NULL,
	"hold_id" text NOT NULL,
	"account_id" text NOT NULL,
	"status" text NOT NULL,
	"provider_hold_ref" text,
	"held_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "escrow_deposits_hold_id_unique" UNIQUE("hold_id"),
	CONSTRAINT "escrow_deposits_status_ck" CHECK (status in ('awaiting', 'held', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "escrow_platform_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"hold_id" text NOT NULL,
	"account_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"provider_ref" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retries" integer DEFAULT 0 NOT NULL,
	"retry_requested_by" text,
	"retry_requested_at" timestamp with time zone,
	"last_error" text,
	"failure_code" text,
	"entry_id" text,
	"instructed_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "escrow_platform_shares_hold_id_unique" UNIQUE("hold_id"),
	CONSTRAINT "escrow_platform_shares_provider_ref_unique" UNIQUE("provider_ref"),
	CONSTRAINT "escrow_platform_shares_amount_ck" CHECK (amount_paise > 0),
	CONSTRAINT "escrow_platform_shares_status_ck" CHECK (status in ('pending', 'instructed', 'settled', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "escrow_statement_breaks" (
	"statement_id" text NOT NULL,
	"break_id" text NOT NULL,
	CONSTRAINT "escrow_statement_breaks_statement_id_break_id_pk" PRIMARY KEY("statement_id","break_id")
);
--> statement-breakpoint
CREATE TABLE "escrow_statement_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"statement_id" text NOT NULL,
	"provider_ref" text NOT NULL,
	"account_ref" text NOT NULL,
	"direction" text NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"matched_record_type" text,
	"matched_record_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "escrow_statement_lines_provider_ref_unique" UNIQUE("provider_ref"),
	CONSTRAINT "escrow_statement_lines_ck" CHECK (amount_paise > 0 and direction in ('credit', 'debit') and kind in ('deposit', 'release', 'refund', 'charge', 'other'))
);
--> statement-breakpoint
CREATE TABLE "escrow_statements" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"statement_date" text NOT NULL,
	"opening_balance_paise" bigint NOT NULL,
	"closing_balance_paise" bigint NOT NULL,
	"ledger_balance_paise" bigint NOT NULL,
	"line_count" integer NOT NULL,
	"breaks_found" integer NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payment_intents" DROP CONSTRAINT "payment_intents_method_ck";--> statement-breakpoint
ALTER TABLE "holds" ADD COLUMN "custody" text DEFAULT 'pa' NOT NULL;--> statement-breakpoint
ALTER TABLE "escrow_credits" ADD CONSTRAINT "escrow_credits_intent_id_payment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "payment_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_deposits" ADD CONSTRAINT "escrow_deposits_intent_id_payment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "payment_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_deposits" ADD CONSTRAINT "escrow_deposits_hold_id_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_deposits" ADD CONSTRAINT "escrow_deposits_account_id_escrow_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "escrow_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_platform_shares" ADD CONSTRAINT "escrow_platform_shares_hold_id_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "holds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_platform_shares" ADD CONSTRAINT "escrow_platform_shares_account_id_escrow_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "escrow_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_statement_breaks" ADD CONSTRAINT "escrow_statement_breaks_statement_id_escrow_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "escrow_statements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_statement_breaks" ADD CONSTRAINT "escrow_statement_breaks_break_id_reconciliation_breaks_id_fk" FOREIGN KEY ("break_id") REFERENCES "reconciliation_breaks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "escrow_statement_lines" ADD CONSTRAINT "escrow_statement_lines_statement_id_escrow_statements_id_fk" FOREIGN KEY ("statement_id") REFERENCES "escrow_statements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "escrow_credits_intent_idx" ON "escrow_credits" USING btree ("intent_id");--> statement-breakpoint
CREATE INDEX "escrow_deposits_account_idx" ON "escrow_deposits" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "escrow_platform_shares_status_idx" ON "escrow_platform_shares" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "escrow_statement_lines_statement_idx" ON "escrow_statement_lines" USING btree ("statement_id");--> statement-breakpoint
CREATE INDEX "escrow_statement_lines_matched_idx" ON "escrow_statement_lines" USING btree ("matched_record_type","matched_record_id");--> statement-breakpoint
CREATE UNIQUE INDEX "escrow_statements_day_uq" ON "escrow_statements" USING btree ("provider","statement_date");--> statement-breakpoint
-- The new checks on existing tables are added NOT VALID (no long lock while every row is read),
-- then validated, which reads the rows without blocking writes (bank-escrow.md §2).
ALTER TABLE "holds" ADD CONSTRAINT "holds_custody_ck" CHECK (custody in ('pa', 'escrow_bank')) NOT VALID;--> statement-breakpoint
ALTER TABLE "holds" VALIDATE CONSTRAINT "holds_custody_ck";--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_method_ck" CHECK (method_requested in ('checkout', 'bank_transfer', 'bank_escrow') and paid_paise >= 0 and paid_paise <= amount_paise) NOT VALID;--> statement-breakpoint
ALTER TABLE "payment_intents" VALIDATE CONSTRAINT "payment_intents_method_ck";