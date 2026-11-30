-- Levies besides GST on orders and checkouts (docs/design/adaptability.md §4.2, R3-16): a project
-- or marketplace order's lines carry their levies (R3-15, in the lines' JSON) and now their sum,
-- and so does a checkout's goods. The money CHECKs become amount = GST + taxable + levy and goods
-- = taxable + GST + levy. Every order and checkout before is 0, so each sum is what it was, and
-- the checks are added NOT VALID (as 0102, 0121): no row can fail them, so none is read under the
-- exclusive lock while orders are placed. New and updated rows are checked at once; a later
-- release may VALIDATE them (a lock that lets writes go on).
ALTER TABLE "materials_orders" ADD COLUMN "levy_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "levy_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" DROP CONSTRAINT "materials_orders_money_ck";--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_money_ck" CHECK ("materials_orders"."amount_paise" > 0 and "materials_orders"."gst_paise" >= 0 and "materials_orders"."taxable_paise" > 0 and "materials_orders"."levy_paise" >= 0 and "materials_orders"."amount_paise" = "materials_orders"."gst_paise" + "materials_orders"."taxable_paise" + "materials_orders"."levy_paise") NOT VALID;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" DROP CONSTRAINT "commerce_checkouts_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_ck" CHECK ("commerce_checkouts"."status" in ('pending_payment', 'paid', 'lapsed') and "commerce_checkouts"."site_state_code" ~ '^[0-9]{2}$' and "commerce_checkouts"."pincode" ~ '^[1-9][0-9]{5}$' and "commerce_checkouts"."taxable_paise" > 0 and "commerce_checkouts"."gst_paise" >= 0 and "commerce_checkouts"."levy_paise" >= 0 and "commerce_checkouts"."goods_paise" = "commerce_checkouts"."taxable_paise" + "commerce_checkouts"."gst_paise" + "commerce_checkouts"."levy_paise" and "commerce_checkouts"."freight_paise" >= 0 and "commerce_checkouts"."freight_gst_paise" >= 0 and "commerce_checkouts"."total_paise" = "commerce_checkouts"."goods_paise" + "commerce_checkouts"."freight_paise" + "commerce_checkouts"."freight_gst_paise" and ("commerce_checkouts"."status" <> 'paid' or "commerce_checkouts"."paid_at" is not null) and ("commerce_checkouts"."status" <> 'lapsed' or "commerce_checkouts"."lapsed_at" is not null)) NOT VALID;--> statement-breakpoint
-- An order's levy is one of its frozen terms, as its taxable value and GST are (0036, 0050).
CREATE OR REPLACE FUNCTION materials_order_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.kind = OLD.kind
    AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
    AND NEW.checkout_id IS NOT DISTINCT FROM OLD.checkout_id
    AND NEW.delivery_mode IS NOT DISTINCT FROM OLD.delivery_mode
    AND NEW.location_id IS NOT DISTINCT FROM OLD.location_id
    AND NEW.freight_paise = OLD.freight_paise
    AND NEW.freight_gst_rate_bps = OLD.freight_gst_rate_bps
    AND NEW.freight_gst_paise = OLD.freight_gst_paise
    AND NEW.customer_id = OLD.customer_id
    AND NEW.seller_org_id = OLD.seller_org_id
    AND NEW.address_id = OLD.address_id
    AND NEW.city = OLD.city
    AND NEW.pincode = OLD.pincode
    AND NEW.site_state_code = OLD.site_state_code
    AND NEW.lines = OLD.lines
    AND NEW.taxable_paise = OLD.taxable_paise
    AND NEW.gst_paise = OLD.gst_paise
    AND NEW.levy_paise = OLD.levy_paise
    AND NEW.amount_paise = OLD.amount_paise
    AND NEW.seller_state_code = OLD.seller_state_code
    AND NEW.interstate = OLD.interstate
    AND NEW.pricing_version = OLD.pricing_version
    AND NEW.priced_at = OLD.priced_at
    AND NEW.intent_id = OLD.intent_id
    AND NEW.hold_id = OLD.hold_id
    AND NEW.invoice_id IS NOT DISTINCT FROM COALESCE(OLD.invoice_id, NEW.invoice_id)
    AND NEW.invoice_number IS NOT DISTINCT FROM COALESCE(OLD.invoice_number, NEW.invoice_number)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'materials order terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
-- A checkout's levy is one of its frozen terms too (0088's list and it).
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
    AND NEW.levy_paise = OLD.levy_paise
    AND NEW.goods_paise = OLD.goods_paise
    AND NEW.freight_paise = OLD.freight_paise
    AND NEW.freight_gst_paise = OLD.freight_gst_paise
    AND NEW.total_paise = OLD.total_paise
    AND NEW.intent_id = OLD.intent_id
    AND NEW.pricing_version = OLD.pricing_version
    AND NEW.priced_at = OLD.priced_at
    AND NEW.installation_paise = OLD.installation_paise
    AND NEW.rfq_id IS NOT DISTINCT FROM OLD.rfq_id
    AND NEW.pickup_location_ids = OLD.pickup_location_ids
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
