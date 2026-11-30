CREATE TABLE "commerce_reorders" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"buyer_org_id" text,
	"name" text NOT NULL,
	"lines" jsonb NOT NULL,
	"cadence" text NOT NULL,
	"every_weeks" integer,
	"day_of_month" integer,
	"city" text NOT NULL,
	"pincode" text,
	"next_on" date NOT NULL,
	"last_offered_on" date,
	"status" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_reorders_ck" CHECK ("commerce_reorders"."status" in ('active', 'paused', 'ended') and char_length("commerce_reorders"."name") between 1 and 60 and jsonb_typeof("commerce_reorders"."lines") = 'array' and jsonb_array_length("commerce_reorders"."lines") between 1 and 50 and (("commerce_reorders"."cadence" = 'weeks' and "commerce_reorders"."every_weeks" between 1 and 12 and "commerce_reorders"."day_of_month" is null) or ("commerce_reorders"."cadence" = 'monthly' and "commerce_reorders"."day_of_month" between 1 and 28 and "commerce_reorders"."every_weeks" is null)) and ("commerce_reorders"."pincode" is null or "commerce_reorders"."pincode" ~ '^[1-9][0-9]{5}$'))
);
--> statement-breakpoint
CREATE TABLE "pricing_trade_volume_rules" (
	"tier" text NOT NULL,
	"min_spend_paise" bigint NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pricing_trade_volume_rules_tier_effective_from_pk" PRIMARY KEY("tier","effective_from"),
	CONSTRAINT "pricing_trade_volume_rules_ck" CHECK ("pricing_trade_volume_rules"."min_spend_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "materials_orders" DROP CONSTRAINT "materials_orders_kind_ck";--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "client_label" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "project_label" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "pickup_location_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "pickup_code_hmac" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "pickup_code_issued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "pickup_code_issues" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "pickup_code_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "picked_up_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "commerce_reorders_due_idx" ON "commerce_reorders" USING btree ("status","next_on");--> statement-breakpoint
CREATE INDEX "commerce_reorders_customer_idx" ON "commerce_reorders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "commerce_checkouts_client_idx" ON "commerce_checkouts" USING btree ("buyer_org_id","client_label") WHERE "commerce_checkouts"."client_label" is not null;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD CONSTRAINT "commerce_checkouts_labels_ck" CHECK (("commerce_checkouts"."client_label" is null or char_length("commerce_checkouts"."client_label") between 1 and 60) and ("commerce_checkouts"."project_label" is null or char_length("commerce_checkouts"."project_label") between 1 and 60) and cardinality("commerce_checkouts"."pickup_location_ids") <= 10);--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_pickup_ck" CHECK (("materials_orders"."delivery_mode" is distinct from 'pickup' or ("materials_orders"."freight_paise" = 0 and "materials_orders"."freight_gst_paise" = 0 and "materials_orders"."shipment_id" is null)) and ("materials_orders"."delivery_mode" is not distinct from 'pickup' or ("materials_orders"."pickup_code_issues" = 0 and "materials_orders"."picked_up_at" is null)) and "materials_orders"."pickup_code_issues" between 0 and 5 and "materials_orders"."pickup_code_attempts" between 0 and 5 and ("materials_orders"."pickup_code_issues" = 0) = ("materials_orders"."pickup_code_hmac" is null));--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_kind_ck" CHECK ("materials_orders"."kind" in ('project', 'marketplace') and ("materials_orders"."kind" = 'marketplace' or "materials_orders"."project_id" is not null) and ("materials_orders"."kind" = 'project' or ("materials_orders"."checkout_id" is not null and "materials_orders"."delivery_mode" is not null)) and ("materials_orders"."delivery_mode" is null or "materials_orders"."delivery_mode" in ('platform', 'seller', 'pickup')) and ("materials_orders"."delivery_mode" not in ('platform', 'pickup') or "materials_orders"."location_id" is not null));--> statement-breakpoint
-- The locations a checkout's goods are collected from join its frozen terms (trade-extras.md E4);
-- its labels are the buyer's and may change (E1).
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
    AND NEW.rfq_id IS NOT DISTINCT FROM OLD.rfq_id
    AND NEW.pickup_location_ids = OLD.pickup_location_ids
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
-- Store pickup (trade-extras.md E4): a pickup's proof is the buyer's code entered at the counter,
-- and its goods leave in the buyer's own vehicle, so the seller generates no e-way bill for it.
ALTER TABLE materials_orders DROP CONSTRAINT materials_orders_ck;--> statement-breakpoint
ALTER TABLE materials_orders ADD CONSTRAINT materials_orders_ck CHECK (
  status IN ('pending_payment', 'paid', 'confirmed', 'dispatched', 'delivered', 'claimed',
    'released', 'refunding', 'refunded', 'cancelled', 'returning')
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'seller', 'staff', 'system'))
  AND site_state_code ~ '^[0-9]{2}$'
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100
  AND (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$')
  AND (status NOT IN ('confirmed', 'dispatched', 'delivered', 'claimed', 'released', 'returning')
    OR (promised_date IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('dispatched', 'delivered', 'claimed', 'released', 'returning')
    OR (invoice_id IS NOT NULL AND invoice_number IS NOT NULL AND dispatched_at IS NOT NULL
      AND (amount_paise <= 5000000 OR eway_bill_number IS NOT NULL
        OR delivery_mode IS NOT DISTINCT FROM 'pickup')))
  AND (status NOT IN ('delivered', 'claimed', 'released', 'returning')
    OR ((cardinality(proof_photo_ids) > 0
        OR (proof_otp_verified AND delivery_mode = 'platform')
        OR (proof_otp_verified AND delivery_mode IS NOT DISTINCT FROM 'pickup'
          AND picked_up_at IS NOT NULL))
      AND delivered_at IS NOT NULL AND release_at IS NOT NULL AND received_by IS NOT NULL))
  AND (status <> 'paid' OR kind = 'project' OR accept_by IS NOT NULL)
);
