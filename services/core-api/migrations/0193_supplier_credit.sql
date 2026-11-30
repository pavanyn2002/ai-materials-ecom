-- Supplier-funded buyer credit (docs/design/supplier-credit.md §3; TD-17). Written by
-- hand, as drizzle-kit would write it. Chained on 0196 (reserved number 0193).
--
-- commerce_supplier_credit_suppliers: a supplier's own switch (D3), off until it opts in.
-- commerce_supplier_credit_accounts: one credit account per supplier organisation and buying
-- business (D2) with its limit, terms in days and the buyer's acceptance of their version (Q7).
-- commerce_supplier_credit_entries: one per order placed on credit (D6): what it came to, what is
-- reversed (SC3) and paid, its delivery and due days (D8), its dispute flag (D11) and the reminder
-- offsets already sent (D13).
-- commerce_supplier_credit_payments: what the supplier says it received and how it was applied
-- (D10); reversed with a reason, never edited. reference, note and flag_note may name a person:
-- registered for erasure (D14).
-- commerce_supplier_credit_over_limits: the supplier's approval of one checkout over the limit (D7).
-- commerce_checkouts.pay_with gains supplier_credit (D4): bought for a business, with no EMI plan.
-- No money is held here: the platform keeps the book of what is owed to the supplier, never the
-- money (SC1).
CREATE TABLE "commerce_supplier_credit_suppliers" (
	"supplier_org_id" text PRIMARY KEY NOT NULL,
	"offered" boolean NOT NULL,
	"updated_by" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_suppliers_ck" CHECK ("commerce_supplier_credit_suppliers"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_supplier_credit_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"supplier_org_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"status" text NOT NULL,
	"limit_paise" bigint NOT NULL,
	"terms_days" integer NOT NULL,
	"terms_version" integer NOT NULL,
	"accepted_version" integer,
	"accepted_by" text,
	"accepted_at" timestamp with time zone,
	"unallocated_paise" bigint NOT NULL,
	"opened_by" text NOT NULL,
	"paused_reason" text,
	"ops_hold" boolean NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_accounts_ck" CHECK ("commerce_supplier_credit_accounts"."status" in ('active', 'paused', 'closed') and "commerce_supplier_credit_accounts"."limit_paise" > 0 and "commerce_supplier_credit_accounts"."terms_days" between 1 and 365 and "commerce_supplier_credit_accounts"."terms_version" >= 1 and "commerce_supplier_credit_accounts"."unallocated_paise" >= 0 and ("commerce_supplier_credit_accounts"."accepted_version" is null) = ("commerce_supplier_credit_accounts"."accepted_at" is null) and ("commerce_supplier_credit_accounts"."accepted_version" is null) = ("commerce_supplier_credit_accounts"."accepted_by" is null) and ("commerce_supplier_credit_accounts"."status" <> 'paused' or "commerce_supplier_credit_accounts"."paused_reason" is not null) and ("commerce_supplier_credit_accounts"."paused_reason" is null or char_length("commerce_supplier_credit_accounts"."paused_reason") between 3 and 500) and "commerce_supplier_credit_accounts"."supplier_org_id" <> "commerce_supplier_credit_accounts"."buyer_org_id" and "commerce_supplier_credit_accounts"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_supplier_credit_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"order_id" text NOT NULL,
	"checkout_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"terms_days" integer NOT NULL,
	"reversed_paise" bigint NOT NULL,
	"paid_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"disputed" boolean NOT NULL,
	"delivered_on" date,
	"due_on" date,
	"over_limit_id" text,
	"reversal_ids" jsonb NOT NULL,
	"reminded_offsets" jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_entries_ck" CHECK ("commerce_supplier_credit_entries"."status" in ('open', 'paid', 'reversed') and "commerce_supplier_credit_entries"."amount_paise" > 0 and "commerce_supplier_credit_entries"."terms_days" between 1 and 365 and "commerce_supplier_credit_entries"."reversed_paise" >= 0 and "commerce_supplier_credit_entries"."paid_paise" >= 0 and "commerce_supplier_credit_entries"."reversed_paise" + "commerce_supplier_credit_entries"."paid_paise" <= "commerce_supplier_credit_entries"."amount_paise" and ("commerce_supplier_credit_entries"."status" = 'reversed') = ("commerce_supplier_credit_entries"."reversed_paise" = "commerce_supplier_credit_entries"."amount_paise") and ("commerce_supplier_credit_entries"."status" = 'paid') = ("commerce_supplier_credit_entries"."reversed_paise" < "commerce_supplier_credit_entries"."amount_paise" and "commerce_supplier_credit_entries"."reversed_paise" + "commerce_supplier_credit_entries"."paid_paise" = "commerce_supplier_credit_entries"."amount_paise") and ("commerce_supplier_credit_entries"."delivered_on" is null) = ("commerce_supplier_credit_entries"."due_on" is null) and jsonb_typeof("commerce_supplier_credit_entries"."reversal_ids") = 'array' and jsonb_typeof("commerce_supplier_credit_entries"."reminded_offsets") = 'array' and "commerce_supplier_credit_entries"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_supplier_credit_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"supplier_org_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"received_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"note" text,
	"allocations" jsonb NOT NULL,
	"unallocated_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"recorded_by" text NOT NULL,
	"reversed_by" text,
	"reversed_at" timestamp with time zone,
	"reverse_reason" text,
	"request_key" text NOT NULL,
	"flagged_by" text,
	"flagged_at" timestamp with time zone,
	"flag_note" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_payments_ck" CHECK ("commerce_supplier_credit_payments"."method" in ('bank_transfer', 'upi', 'cheque', 'cash', 'other') and "commerce_supplier_credit_payments"."amount_paise" > 0 and "commerce_supplier_credit_payments"."unallocated_paise" between 0 and "commerce_supplier_credit_payments"."amount_paise" and "commerce_supplier_credit_payments"."status" in ('recorded', 'reversed') and ("commerce_supplier_credit_payments"."status" = 'reversed') = ("commerce_supplier_credit_payments"."reversed_at" is not null) and ("commerce_supplier_credit_payments"."reversed_at" is null) = ("commerce_supplier_credit_payments"."reversed_by" is null) and ("commerce_supplier_credit_payments"."reversed_at" is null) = ("commerce_supplier_credit_payments"."reverse_reason" is null) and ("commerce_supplier_credit_payments"."reverse_reason" is null or char_length("commerce_supplier_credit_payments"."reverse_reason") between 3 and 500) and ("commerce_supplier_credit_payments"."reference" is null or char_length("commerce_supplier_credit_payments"."reference") between 1 and 120) and ("commerce_supplier_credit_payments"."note" is null or char_length("commerce_supplier_credit_payments"."note") between 1 and 500) and ("commerce_supplier_credit_payments"."flagged_at" is null) = ("commerce_supplier_credit_payments"."flagged_by" is null) and ("commerce_supplier_credit_payments"."flag_note" is null or char_length("commerce_supplier_credit_payments"."flag_note") between 3 and 500) and jsonb_typeof("commerce_supplier_credit_payments"."allocations") = 'array' and char_length("commerce_supplier_credit_payments"."request_key") between 8 and 80 and "commerce_supplier_credit_payments"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_supplier_credit_over_limits" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"asked_by" text NOT NULL,
	"note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"expires_at" timestamp with time zone,
	"checkout_id" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_credit_over_limits_ck" CHECK ("commerce_supplier_credit_over_limits"."status" in ('asked', 'approved', 'refused', 'used', 'expired', 'withdrawn') and "commerce_supplier_credit_over_limits"."amount_paise" > 0 and ("commerce_supplier_credit_over_limits"."decided_at" is null) = ("commerce_supplier_credit_over_limits"."decided_by" is null) and ("commerce_supplier_credit_over_limits"."decided_at" is null) = ("commerce_supplier_credit_over_limits"."status" in ('asked', 'withdrawn')) and ("commerce_supplier_credit_over_limits"."status" = 'used') = ("commerce_supplier_credit_over_limits"."checkout_id" is not null) and ("commerce_supplier_credit_over_limits"."note" is null or char_length("commerce_supplier_credit_over_limits"."note") between 3 and 500) and ("commerce_supplier_credit_over_limits"."decision_reason" is null or char_length("commerce_supplier_credit_over_limits"."decision_reason") between 3 and 500) and "commerce_supplier_credit_over_limits"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_entries" ADD CONSTRAINT "commerce_supplier_credit_entries_account_id_commerce_supplier_credit_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "commerce_supplier_credit_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_entries" ADD CONSTRAINT "commerce_supplier_credit_entries_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_payments" ADD CONSTRAINT "commerce_supplier_credit_payments_account_id_commerce_supplier_credit_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "commerce_supplier_credit_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_credit_over_limits" ADD CONSTRAINT "commerce_supplier_credit_over_limits_account_id_commerce_supplier_credit_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "commerce_supplier_credit_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_credit_accounts_pair_uq" ON "commerce_supplier_credit_accounts" USING btree ("supplier_org_id","buyer_org_id");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_accounts_buyer_idx" ON "commerce_supplier_credit_accounts" USING btree ("buyer_org_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_credit_entries_order_uq" ON "commerce_supplier_credit_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_entries_account_idx" ON "commerce_supplier_credit_entries" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_entries_due_idx" ON "commerce_supplier_credit_entries" USING btree ("due_on") WHERE "commerce_supplier_credit_entries"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_credit_payments_key_uq" ON "commerce_supplier_credit_payments" USING btree ("supplier_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_payments_account_idx" ON "commerce_supplier_credit_payments" USING btree ("account_id","received_on");--> statement-breakpoint
CREATE INDEX "commerce_supplier_credit_over_limits_account_idx" ON "commerce_supplier_credit_over_limits" USING btree ("account_id","status");--> statement-breakpoint
ALTER TABLE "commerce_checkouts" DROP CONSTRAINT "commerce_checkouts_pay_with_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_pay_with_ck" CHECK ("commerce_checkouts"."pay_with" in ('checkout', 'trade_credit', 'bank_transfer', 'supplier_credit') and ("commerce_checkouts"."pay_with" = 'checkout' or ("commerce_checkouts"."pay_with" = 'trade_credit' and "commerce_checkouts"."buyer_org_id" is not null and "commerce_checkouts"."emi_plan" is null) or ("commerce_checkouts"."pay_with" = 'bank_transfer' and "commerce_checkouts"."emi_plan" is null) or ("commerce_checkouts"."pay_with" = 'supplier_credit' and "commerce_checkouts"."buyer_org_id" is not null and "commerce_checkouts"."emi_plan" is null)));
