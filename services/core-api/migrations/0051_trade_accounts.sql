CREATE TABLE "commerce_cart_buyers" (
	"customer_id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "network_parties" DROP CONSTRAINT "network_parties_unregistered_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "buyer_org_id" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "buyer" jsonb;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "profession" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "trade_tier" text;--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "trade_tier_note" text;--> statement-breakpoint
CREATE INDEX "commerce_checkouts_buyer_idx" ON "commerce_checkouts" USING btree ("buyer_org_id","paid_at");--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_buyer_ck" CHECK (("commerce_checkouts"."buyer_org_id" is null) = ("commerce_checkouts"."buyer" is null));--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_trade_ck" CHECK (("network_parties"."kind" = 'trade_buyer') = ("network_parties"."profession" is not null) and ("network_parties"."trade_tier" is null or "network_parties"."kind" in ('trade_buyer', 'vendor')));--> statement-breakpoint
ALTER TABLE "network_parties" ADD CONSTRAINT "network_parties_unregistered_ck" CHECK ("network_parties"."gst_classification" = 'registered' or ("network_parties"."kind" = 'vendor' and "network_parties"."gstin" is null and not "network_parties"."supplies_materials") or ("network_parties"."kind" = 'trade_buyer' and "network_parties"."gstin" is null));--> statement-breakpoint
-- Trade accounts (trade-accounts.md T3): whom a checkout was bought for, and the business as its
-- invoices name it, join the checkout's frozen terms.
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
