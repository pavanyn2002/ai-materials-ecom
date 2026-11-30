CREATE TABLE "aftersales_amc_plans" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"service_code" text NOT NULL,
	"package_id" text NOT NULL,
	"visits_per_year" integer NOT NULL,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "aftersales_amc_plans_ck" CHECK ("aftersales_amc_plans"."status" in ('draft', 'active', 'archived')
        and "aftersales_amc_plans"."visits_per_year" between 1 and 12
        and char_length("aftersales_amc_plans"."name") between 1 and 80
        and char_length("aftersales_amc_plans"."summary") <= 500)
);
--> statement-breakpoint
CREATE TABLE "aftersales_amc_prices" (
	"plan_id" text NOT NULL,
	"city" text NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "aftersales_amc_prices_plan_id_city_pk" PRIMARY KEY("plan_id","city"),
	CONSTRAINT "aftersales_amc_prices_ck" CHECK ("aftersales_amc_prices"."taxable_paise" >= 100)
);
--> statement-breakpoint
CREATE TABLE "aftersales_amc_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"plan_version" integer NOT NULL,
	"name" text NOT NULL,
	"service_code" text NOT NULL,
	"package_id" text NOT NULL,
	"visits" integer NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"paid_paise" bigint NOT NULL,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"site_state_code" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"intent_id" text NOT NULL,
	"renewed_from" text,
	"status" text NOT NULL,
	"notified_visit_no" integer DEFAULT 0 NOT NULL,
	"notify_on" date,
	"renewal_reminders" integer DEFAULT 0 NOT NULL,
	"cancel_reason" text,
	"cancelled_by" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "aftersales_amc_subscriptions_ck" CHECK ("aftersales_amc_subscriptions"."status" in ('pending_payment', 'active', 'lapsed', 'cancelled', 'ended')
        and "aftersales_amc_subscriptions"."visits" between 1 and 12
        and "aftersales_amc_subscriptions"."taxable_paise" >= 100 * "aftersales_amc_subscriptions"."visits"
        and "aftersales_amc_subscriptions"."paid_paise" >= "aftersales_amc_subscriptions"."taxable_paise"
        and "aftersales_amc_subscriptions"."ends_on" > "aftersales_amc_subscriptions"."starts_on"
        and "aftersales_amc_subscriptions"."notified_visit_no" between 0 and "aftersales_amc_subscriptions"."visits"
        and "aftersales_amc_subscriptions"."renewal_reminders" between 0 and 2
        and (("aftersales_amc_subscriptions"."status" = 'cancelled') = ("aftersales_amc_subscriptions"."cancelled_by" is not null))
        and ("aftersales_amc_subscriptions"."cancelled_by" is null or "aftersales_amc_subscriptions"."cancelled_by" in ('customer', 'staff')))
);
--> statement-breakpoint
ALTER TABLE "quick_jobs" ALTER COLUMN "package_quote_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "amc_subscription_id" text;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "amc_visit_no" integer;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "due_on" date;--> statement-breakpoint
CREATE INDEX "aftersales_amc_plans_status_idx" ON "aftersales_amc_plans" USING btree ("status","name");--> statement-breakpoint
CREATE INDEX "aftersales_amc_subscriptions_status_idx" ON "aftersales_amc_subscriptions" USING btree ("status","ends_on");--> statement-breakpoint
CREATE INDEX "aftersales_amc_subscriptions_notify_idx" ON "aftersales_amc_subscriptions" USING btree ("status","notify_on");--> statement-breakpoint
CREATE INDEX "aftersales_amc_subscriptions_customer_idx" ON "aftersales_amc_subscriptions" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "aftersales_amc_subscriptions_intent_uq" ON "aftersales_amc_subscriptions" USING btree ("intent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "aftersales_amc_subscriptions_renewal_uq" ON "aftersales_amc_subscriptions" USING btree ("renewed_from") WHERE "aftersales_amc_subscriptions"."renewed_from" is not null and "aftersales_amc_subscriptions"."status" <> 'lapsed';--> statement-breakpoint
CREATE UNIQUE INDEX "quick_jobs_amc_visit_uq" ON "quick_jobs" USING btree ("amc_subscription_id","amc_visit_no");--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD CONSTRAINT "quick_jobs_amc_ck" CHECK ((("quick_jobs"."amc_subscription_id" is null) = ("quick_jobs"."amc_visit_no" is null) and ("quick_jobs"."amc_subscription_id" is null) = ("quick_jobs"."due_on" is null) and ("quick_jobs"."package_quote_id" is null) = ("quick_jobs"."amc_subscription_id" is not null) and ("quick_jobs"."amc_visit_no" is null or "quick_jobs"."amc_visit_no" between 1 and 12)));--> statement-breakpoint
-- An AMC plan's visit (amc-plans.md §2, §3) waits `unscheduled` without a time, as an
-- installation does, until its window opens and the customer chooses one.
ALTER TABLE quick_jobs DROP CONSTRAINT quick_jobs_ck;--> statement-breakpoint
ALTER TABLE quick_jobs ADD CONSTRAINT quick_jobs_ck CHECK (
  status IN ('pending_payment', 'unscheduled', 'paid', 'assigned', 'accepted', 'completed',
    'approved', 'issue', 'settling', 'released', 'refunding', 'refunded', 'cancelled')
  AND (gst_payer IS NULL OR gst_payer IN ('vendor', 'platform'))
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'staff', 'system'))
  AND minutes BETWEEN 30 AND 480
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND intent_id IS NOT NULL
  AND hold_id IS NOT NULL
  AND (status NOT IN ('assigned', 'accepted', 'completed', 'approved', 'issue', 'settling')
    OR (vendor_org_id IS NOT NULL AND gst_payer IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('completed', 'approved', 'issue', 'settling')
    OR (cardinality(proof_photo_ids) > 0 AND completed_at IS NOT NULL AND auto_release_at IS NOT NULL))
  AND (status <> 'issue' OR issue IS NOT NULL)
  AND (status <> 'settling' OR split_refund_paise IS NOT NULL)
  AND (split_refund_paise IS NULL OR split_refund_paise > 0)
  AND ((order_id IS NULL) = (variant_id IS NULL))
  AND (order_id IS NULL OR amc_subscription_id IS NULL)
  AND (starts_at IS NOT NULL
    OR ((order_id IS NOT NULL OR amc_subscription_id IS NOT NULL) AND booking_id IS NULL
      AND status IN ('pending_payment', 'unscheduled', 'cancelled', 'refunding', 'refunded')))
  AND (status <> 'unscheduled'
    OR ((order_id IS NOT NULL OR amc_subscription_id IS NOT NULL) AND starts_at IS NULL))
);--> statement-breakpoint
-- A visit's plan, number and due date are among its frozen terms; it has no package quote.
CREATE OR REPLACE FUNCTION quick_job_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.customer_id = OLD.customer_id
    AND NEW.package_quote_id IS NOT DISTINCT FROM OLD.package_quote_id
    AND NEW.address_id = OLD.address_id
    AND NEW.amount_paise = OLD.amount_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.taxable_paise = OLD.taxable_paise
    AND NEW.fee_paise = OLD.fee_paise
    AND NEW.fee_gst_paise = OLD.fee_gst_paise
    AND NEW.intent_id IS NOT DISTINCT FROM OLD.intent_id
    AND NEW.hold_id IS NOT DISTINCT FROM OLD.hold_id
    AND NEW.order_id IS NOT DISTINCT FROM OLD.order_id
    AND NEW.variant_id IS NOT DISTINCT FROM OLD.variant_id
    AND NEW.amc_subscription_id IS NOT DISTINCT FROM OLD.amc_subscription_id
    AND NEW.amc_visit_no IS NOT DISTINCT FROM OLD.amc_visit_no
    AND NEW.due_on IS NOT DISTINCT FROM OLD.due_on
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quick job terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;