CREATE TABLE "commerce_cart_installations" (
	"customer_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_cart_installations_customer_id_variant_id_pk" PRIMARY KEY("customer_id","variant_id")
);
--> statement-breakpoint
ALTER TABLE "quick_jobs" ALTER COLUMN "starts_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogue_categories" ADD COLUMN "installation_package_id" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "installation_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "order_id" text;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "variant_id" text;--> statement-breakpoint
ALTER TABLE "quick_jobs" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalogue_categories" ADD CONSTRAINT "catalogue_categories_installation_package_id_catalogue_packages_id_fk" FOREIGN KEY ("installation_package_id") REFERENCES "catalogue_packages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "quick_jobs_order_line_uq" ON "quick_jobs" USING btree ("order_id","variant_id") WHERE "quick_jobs"."status" not in ('cancelled', 'refunding', 'refunded');--> statement-breakpoint
-- installation.md §2: an installation waits unscheduled, without a time, until its goods arrive.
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
  AND (starts_at IS NOT NULL
    OR (order_id IS NOT NULL AND booking_id IS NULL
      AND status IN ('pending_payment', 'unscheduled', 'cancelled', 'refunding', 'refunded')))
  AND (status <> 'unscheduled' OR (order_id IS NOT NULL AND starts_at IS NULL))
);--> statement-breakpoint
ALTER TABLE commerce_checkouts ADD CONSTRAINT commerce_checkouts_installation_ck CHECK (installation_paise >= 0);--> statement-breakpoint
-- The goods an installation is for are among its frozen terms (installation.md N6).
CREATE OR REPLACE FUNCTION quick_job_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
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
    AND NEW.order_id IS NOT DISTINCT FROM OLD.order_id
    AND NEW.variant_id IS NOT DISTINCT FROM OLD.variant_id
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'quick job terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
-- What the checkout's installations came to is among its frozen terms (installation.md N3).
CREATE OR REPLACE FUNCTION commerce_checkout_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.customer_id = OLD.customer_id
    AND NEW.address_id = OLD.address_id
    AND NEW.city = OLD.city
    AND NEW.pincode = OLD.pincode
    AND NEW.site_state_code = OLD.site_state_code
    AND NEW.buyer_org_id IS NOT DISTINCT FROM OLD.buyer_org_id
    AND NEW.buyer IS NOT DISTINCT FROM OLD.buyer
    AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
    AND NEW.taxable_paise = OLD.taxable_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.goods_paise = OLD.goods_paise
    AND NEW.freight_paise = OLD.freight_paise
    AND NEW.freight_gst_paise = OLD.freight_gst_paise
    AND NEW.total_paise = OLD.total_paise
    AND NEW.intent_id = OLD.intent_id
    AND NEW.pricing_version = OLD.pricing_version
    AND NEW.priced_at = OLD.priced_at
    AND NEW.installation_paise = OLD.installation_paise
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
