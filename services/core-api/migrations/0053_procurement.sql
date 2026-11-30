ALTER TABLE "commerce_checkouts" ADD COLUMN "project_id" text;--> statement-breakpoint
CREATE INDEX "commerce_checkouts_project_idx" ON "commerce_checkouts" USING btree ("buyer_org_id","project_id","paid_at");--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_project_ck" CHECK ("commerce_checkouts"."project_id" is null or "commerce_checkouts"."buyer_org_id" is not null);--> statement-breakpoint
-- Vendor procurement (procurement.md V3): the project a checkout was bought for joins its frozen
-- terms, with the business it was bought for (trade-accounts.md T3).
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
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
