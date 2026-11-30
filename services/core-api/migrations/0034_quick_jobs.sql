CREATE TABLE "quick_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"package_quote_id" text NOT NULL,
	"service_code" text NOT NULL,
	"package_name" text NOT NULL,
	"quantity" text NOT NULL,
	"unit" text NOT NULL,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"site_state_code" text NOT NULL,
	"notes" text,
	"starts_at" timestamp with time zone NOT NULL,
	"minutes" integer NOT NULL,
	"booking_id" text,
	"vendor_org_id" text,
	"declined_by" text[] DEFAULT '{}' NOT NULL,
	"gst_payer" text,
	"amount_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"fee_paise" bigint NOT NULL,
	"fee_gst_paise" bigint NOT NULL,
	"intent_id" text,
	"hold_id" text,
	"status" text NOT NULL,
	"proof_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"completed_at" timestamp with time zone,
	"auto_release_at" timestamp with time zone,
	"issue" text,
	"released_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" text,
	"accepted_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "quick_jobs_money_ck" CHECK ("quick_jobs"."amount_paise" > 0 and "quick_jobs"."gst_paise" >= 0 and "quick_jobs"."taxable_paise" > 0 and "quick_jobs"."amount_paise" = "quick_jobs"."gst_paise" + "quick_jobs"."taxable_paise" and "quick_jobs"."fee_paise" >= 0 and "quick_jobs"."fee_gst_paise" >= 0)
);
--> statement-breakpoint
ALTER TABLE "catalogue_packages" ADD COLUMN "job_minutes" integer;--> statement-breakpoint
CREATE INDEX "quick_jobs_status_idx" ON "quick_jobs" USING btree ("status","starts_at");--> statement-breakpoint
CREATE INDEX "quick_jobs_vendor_idx" ON "quick_jobs" USING btree ("vendor_org_id","status");--> statement-breakpoint
CREATE INDEX "quick_jobs_customer_idx" ON "quick_jobs" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quick_jobs_hold_uq" ON "quick_jobs" USING btree ("hold_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quick_jobs_package_quote_uq" ON "quick_jobs" USING btree ("package_quote_id") WHERE "quick_jobs"."status" not in ('cancelled', 'refunding', 'refunded');--> statement-breakpoint
-- A quick job's price is its package quote's, frozen (docs/design/quick-jobs.md Q1): who booked
-- it, for what, where, and the money it holds never change, and jobs are never deleted.
CREATE FUNCTION quick_job_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.customer_id = OLD.customer_id
    AND NEW.package_quote_id = OLD.package_quote_id
    AND NEW.address_id = OLD.address_id
    AND NEW.amount_paise = OLD.amount_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.taxable_paise = OLD.taxable_paise
    AND NEW.fee_paise = OLD.fee_paise
    AND NEW.fee_gst_paise = OLD.fee_gst_paise
    AND NEW.intent_id IS NOT DISTINCT FROM OLD.intent_id
    AND NEW.hold_id IS NOT DISTINCT FROM OLD.hold_id
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quick job terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER quick_jobs_terms_frozen BEFORE UPDATE OR DELETE ON quick_jobs
  FOR EACH ROW EXECUTE FUNCTION quick_job_terms_frozen();
--> statement-breakpoint
-- The states and the columns they need (quick-jobs.md §2, §3): every job has its intent and hold,
-- a confirmed one its vendor and GST payer (Q5), a completed one its proof and auto-release time,
-- an issue its words. `released` follows Payments, so it asks for nothing more.
ALTER TABLE quick_jobs ADD CONSTRAINT quick_jobs_ck CHECK (
  status IN ('pending_payment', 'paid', 'assigned', 'accepted', 'completed', 'approved', 'issue',
    'released', 'refunding', 'refunded', 'cancelled')
  AND (gst_payer IS NULL OR gst_payer IN ('vendor', 'platform'))
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'staff', 'system'))
  AND minutes BETWEEN 30 AND 480
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND intent_id IS NOT NULL
  AND hold_id IS NOT NULL
  AND (status NOT IN ('assigned', 'accepted', 'completed', 'approved', 'issue')
    OR (vendor_org_id IS NOT NULL AND gst_payer IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('completed', 'approved', 'issue')
    OR (cardinality(proof_photo_ids) > 0 AND completed_at IS NOT NULL AND auto_release_at IS NOT NULL))
  AND (status <> 'issue' OR issue IS NOT NULL)
);
--> statement-breakpoint
-- Quick jobs take half an hour to a working day, in half hours (quick-jobs.md Q1).
ALTER TABLE catalogue_packages ADD CONSTRAINT catalogue_packages_job_minutes_ck CHECK (
  job_minutes IS NULL OR (job_minutes BETWEEN 30 AND 480 AND job_minutes % 30 = 0)
);