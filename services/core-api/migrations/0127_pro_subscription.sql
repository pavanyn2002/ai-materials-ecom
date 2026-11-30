CREATE TABLE "network_pro_charges" (
	"charge_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"payments_subscription_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"charged_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "network_pro_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"status" text NOT NULL,
	"trial_started_at" timestamp with time zone,
	"trial_ends_at" timestamp with time zone,
	"paid_through" timestamp with time zone,
	"payments_subscription_id" text,
	"taxable_paise" bigint,
	"gst_paise" bigint,
	"total_paise" bigint,
	"subscribe_key" text,
	"auth_url" text,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	"created_by" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_pro_subscriptions_org_id_unique" UNIQUE("org_id"),
	CONSTRAINT "network_pro_subscriptions_ck" CHECK ("network_pro_subscriptions"."status" in ('trialing', 'pending', 'authorised', 'active', 'halted', 'cancelled')
        and (num_nulls("network_pro_subscriptions"."taxable_paise", "network_pro_subscriptions"."gst_paise", "network_pro_subscriptions"."total_paise") = 3
          or (num_nulls("network_pro_subscriptions"."taxable_paise", "network_pro_subscriptions"."gst_paise", "network_pro_subscriptions"."total_paise") = 0
            and "network_pro_subscriptions"."total_paise" = "network_pro_subscriptions"."taxable_paise" + "network_pro_subscriptions"."gst_paise")))
);
--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "advanced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "network_pro_charges_org_idx" ON "network_pro_charges" USING btree ("org_id","charged_at");--> statement-breakpoint
CREATE INDEX "network_pro_subscriptions_status_idx" ON "network_pro_subscriptions" USING btree ("status");
