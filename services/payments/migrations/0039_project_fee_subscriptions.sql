ALTER TABLE "billing_subscriptions" ADD COLUMN "purpose" text DEFAULT 'pro_plan' NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "subject_ref" text;--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD COLUMN "max_charges" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
CREATE INDEX "billing_subscriptions_subject_idx" ON "billing_subscriptions" USING btree ("subject_ref");--> statement-breakpoint
ALTER TABLE "billing_subscriptions" ADD CONSTRAINT "billing_subscriptions_purpose_ck" CHECK ("billing_subscriptions"."purpose" in ('pro_plan', 'project_fee')
        and ("billing_subscriptions"."purpose" = 'project_fee') = ("billing_subscriptions"."subject_ref" is not null)
        and "billing_subscriptions"."max_charges" between 1 and 120);