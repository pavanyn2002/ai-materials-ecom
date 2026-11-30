CREATE TABLE "billing_charges" (
	"id" text PRIMARY KEY NOT NULL,
	"subscription_id" text NOT NULL,
	"party_ref" text NOT NULL,
	"provider_payment_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"entry_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"charged_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_charges_provider_payment_ref_unique" UNIQUE("provider_payment_ref"),
	CONSTRAINT "billing_charges_amounts_ck" CHECK (taxable_paise > 0 AND gst_paise >= 0 AND amount_paise = taxable_paise + gst_paise)
);
--> statement-breakpoint
CREATE TABLE "billing_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"amount_paise" bigint NOT NULL,
	"provider" text NOT NULL,
	"provider_plan_ref" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"party_ref" text NOT NULL,
	"plan_id" text NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"recipient" jsonb NOT NULL,
	"provider" text NOT NULL,
	"provider_subscription_ref" text,
	"auth_url" text,
	"start_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_subscriptions_provider_subscription_ref_unique" UNIQUE("provider_subscription_ref"),
	CONSTRAINT "billing_subscriptions_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "billing_subscriptions_amounts_ck" CHECK (taxable_paise > 0 AND gst_paise >= 0 AND total_paise = taxable_paise + gst_paise)
);
--> statement-breakpoint
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_subscription_id_billing_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "billing_subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_plan_id_billing_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "billing_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_charges_subscription_idx" ON "billing_charges" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "billing_charges_charged_idx" ON "billing_charges" USING btree ("charged_at");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_plans_amount_uq" ON "billing_plans" USING btree ("provider","amount_paise");--> statement-breakpoint
CREATE INDEX "billing_subscriptions_party_idx" ON "billing_subscriptions" USING btree ("party_ref","created_at");--> statement-breakpoint
-- Hand-written (pro-subscription.md §2): {Brand}'s invoice for a Pro subscription's charge, issued
-- with the charge's journal entry.
ALTER TABLE invoices DROP CONSTRAINT invoices_kind_ck;--> statement-breakpoint
ALTER TABLE invoices ADD CONSTRAINT invoices_kind_ck CHECK (
  kind IN ('commission', 'platform_fee', 'service_9_5', 'supply', 'credit_note', 'subscription')
  AND (entry_id IS NOT NULL OR kind IN ('supply', 'credit_note'))
  AND ((kind = 'credit_note') = (original_invoice_id IS NOT NULL))
);
