CREATE TABLE "commerce_cart_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"offer_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_cart_lines_quantity_ck" CHECK ("commerce_cart_lines"."quantity" between 1 and 100000)
);
--> statement-breakpoint
CREATE TABLE "commerce_checkouts" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"site_state_code" text NOT NULL,
	"delivery" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"goods_paise" bigint NOT NULL,
	"freight_paise" bigint NOT NULL,
	"freight_gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"intent_id" text NOT NULL,
	"status" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"pricing_version" integer NOT NULL,
	"priced_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	"lapsed_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_checkouts_intent_id_unique" UNIQUE("intent_id"),
	CONSTRAINT "commerce_checkouts_ck" CHECK ("commerce_checkouts"."status" in ('pending_payment', 'paid', 'lapsed') and "commerce_checkouts"."site_state_code" ~ '^[0-9]{2}$' and "commerce_checkouts"."pincode" ~ '^[1-9][0-9]{5}$' and "commerce_checkouts"."taxable_paise" > 0 and "commerce_checkouts"."gst_paise" >= 0 and "commerce_checkouts"."goods_paise" = "commerce_checkouts"."taxable_paise" + "commerce_checkouts"."gst_paise" and "commerce_checkouts"."freight_paise" >= 0 and "commerce_checkouts"."freight_gst_paise" >= 0 and "commerce_checkouts"."total_paise" = "commerce_checkouts"."goods_paise" + "commerce_checkouts"."freight_paise" + "commerce_checkouts"."freight_gst_paise" and ("commerce_checkouts"."status" <> 'paid' or "commerce_checkouts"."paid_at" is not null) and ("commerce_checkouts"."status" <> 'lapsed' or "commerce_checkouts"."lapsed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "commerce_returns" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"reason" text NOT NULL,
	"description" text NOT NULL,
	"photo_ids" text[] NOT NULL,
	"lines" jsonb NOT NULL,
	"outcome" text NOT NULL,
	"status" text NOT NULL,
	"refund_lines" jsonb NOT NULL,
	"refund_paise" bigint NOT NULL,
	"shipment_id" text,
	"replacement_shipment_id" text,
	"received_at" timestamp with time zone,
	"refund_requested_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"replaced_at" timestamp with time zone,
	"credit_note_id" text,
	"settled_at" timestamp with time zone,
	"withdrawn_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_returns_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "commerce_returns_ck" CHECK ("commerce_returns"."status" in ('requested', 'picked_up', 'received', 'refunding', 'refunded', 'replacing', 'replaced', 'settled', 'withdrawn') and "commerce_returns"."reason" in ('damaged', 'defective', 'wrong_item', 'not_as_described', 'not_needed') and "commerce_returns"."outcome" in ('refund', 'replace') and cardinality("commerce_returns"."photo_ids") > 0 and jsonb_typeof("commerce_returns"."lines") = 'array' and jsonb_array_length("commerce_returns"."lines") > 0 and "commerce_returns"."refund_paise" > 0 and ("commerce_returns"."status" not in ('received', 'refunding', 'refunded', 'replacing', 'replaced') or "commerce_returns"."received_at" is not null) and ("commerce_returns"."status" not in ('refunding', 'refunded') or ("commerce_returns"."outcome" = 'refund' and "commerce_returns"."refund_requested_at" is not null)) and ("commerce_returns"."status" <> 'refunded' or "commerce_returns"."refunded_at" is not null) and ("commerce_returns"."status" not in ('replacing', 'replaced') or "commerce_returns"."outcome" = 'replace') and ("commerce_returns"."status" <> 'replaced' or "commerce_returns"."replaced_at" is not null) and ("commerce_returns"."status" <> 'withdrawn' or "commerce_returns"."withdrawn_at" is not null) and ("commerce_returns"."status" <> 'settled' or ("commerce_returns"."settled_at" is not null and ("commerce_returns"."outcome" = 'replace' or "commerce_returns"."credit_note_id" is not null))))
);
--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" DROP CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "materials_orders" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_locations" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "commerce_locations" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "logistics_tracking_events" ADD COLUMN "tried_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "kind" text DEFAULT 'project' NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "checkout_id" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "delivery_mode" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "location_id" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "freight_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "freight_gst_rate_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "freight_gst_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "accept_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "shipment_id" text;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "proof_otp_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "refund_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "materials_orders" ADD COLUMN "refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_cart_lines" ADD CONSTRAINT "commerce_cart_lines_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_returns" ADD CONSTRAINT "commerce_returns_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_cart_lines_uq" ON "commerce_cart_lines" USING btree ("customer_id","variant_id");--> statement-breakpoint
CREATE INDEX "commerce_checkouts_customer_idx" ON "commerce_checkouts" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "commerce_returns_status_idx" ON "commerce_returns" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "materials_orders_checkout_idx" ON "materials_orders" USING btree ("checkout_id");--> statement-breakpoint
CREATE INDEX "materials_orders_kind_idx" ON "materials_orders" USING btree ("kind","status","accept_by");--> statement-breakpoint
ALTER TABLE "commerce_locations" ADD CONSTRAINT "commerce_locations_contact_ck" CHECK (("commerce_locations"."contact_name" is null) = ("commerce_locations"."contact_phone" is null) and ("commerce_locations"."contact_phone" is null or "commerce_locations"."contact_phone" ~ '^[6-9][0-9]{9}$'));--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_ck" CHECK ("commerce_stock_movements"."kind" in ('set', 'reserved', 'released', 'sold', 'restocked') and "commerce_stock_movements"."source" in ('sync', 'edit', 'checkout', 'expiry', 'cancellation') and "commerce_stock_movements"."on_hand_after" >= 0 and "commerce_stock_movements"."reserved_after" >= 0);--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_kind_ck" CHECK ("materials_orders"."kind" in ('project', 'marketplace') and ("materials_orders"."kind" = 'marketplace' or "materials_orders"."project_id" is not null) and ("materials_orders"."kind" = 'project' or ("materials_orders"."checkout_id" is not null and "materials_orders"."delivery_mode" is not null)) and ("materials_orders"."delivery_mode" is null or "materials_orders"."delivery_mode" in ('platform', 'seller')) and ("materials_orders"."delivery_mode" is distinct from 'platform' or "materials_orders"."location_id" is not null));--> statement-breakpoint
ALTER TABLE "materials_orders" ADD CONSTRAINT "materials_orders_freight_ck" CHECK ("materials_orders"."freight_paise" >= 0 and "materials_orders"."freight_gst_paise" >= 0 and "materials_orders"."freight_gst_rate_bps" between 0 and 10000 and ("materials_orders"."kind" = 'marketplace' or ("materials_orders"."freight_paise" = 0 and "materials_orders"."freight_gst_paise" = 0)));--> statement-breakpoint
-- Seller orders (docs/design/marketplace-orders.md §2, §3): `returning` joins the states, and a
-- platform delivery's proof may be the carrier's verified OTP instead of a photo (M5).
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
      AND (amount_paise <= 5000000 OR eway_bill_number IS NOT NULL)))
  AND (status NOT IN ('delivered', 'claimed', 'released', 'returning')
    OR ((cardinality(proof_photo_ids) > 0 OR (proof_otp_verified AND delivery_mode = 'platform'))
      AND delivered_at IS NOT NULL AND release_at IS NOT NULL AND received_by IS NOT NULL))
  AND (status <> 'paid' OR kind = 'project' OR accept_by IS NOT NULL)
);
--> statement-breakpoint
-- The terms frozen since R1-11 (C2), now with a seller order's own: its kind, checkout, who
-- carries it, where from, and the freight in its hold. A project order's project is still fixed.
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
-- A checkout's terms (M1): whose, for which site, at what totals and into which intent; never
-- deleted. Its delivery contact is personal data and stays erasable.
CREATE FUNCTION commerce_checkout_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.customer_id = OLD.customer_id
    AND NEW.address_id = OLD.address_id
    AND NEW.city = OLD.city
    AND NEW.pincode = OLD.pincode
    AND NEW.site_state_code = OLD.site_state_code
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
--> statement-breakpoint
CREATE TRIGGER commerce_checkouts_terms_frozen BEFORE UPDATE OR DELETE ON commerce_checkouts
  FOR EACH ROW EXECUTE FUNCTION commerce_checkout_terms_frozen();
--> statement-breakpoint
-- Shipments for a return's pickup and its replacement (marketplace-orders.md §6).
ALTER TABLE logistics_shipments DROP CONSTRAINT logistics_shipments_ck;--> statement-breakpoint
ALTER TABLE logistics_shipments ADD CONSTRAINT logistics_shipments_ck CHECK (
  status IN ('quoted', 'booked', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered',
    'failed', 'cancelled', 'returned')
  AND reference_kind IN ('materials_order', 'seller_order', 'seller_order_return',
    'seller_order_replacement')
  AND pickup_pincode ~ '^[1-9][0-9]{5}$' AND delivery_pincode ~ '^[1-9][0-9]{5}$'
  AND margin_bps BETWEEN 0 AND 10000 AND freight_gst_rate_bps BETWEEN 0 AND 10000
  AND lead_days >= 0 AND transit_days >= 0
  AND ready_date <= pickup_date AND pickup_date <= promised_date
  AND jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 50
  AND (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$')
  AND (status IN ('quoted', 'cancelled')
    OR (provider_ref IS NOT NULL AND awb IS NOT NULL AND booked_at IS NOT NULL))
  AND (status IN ('quoted', 'cancelled') OR declared_value_paise <= 5000000
    OR eway_bill_number IS NOT NULL)
  AND (status <> 'delivered' OR (delivered_at IS NOT NULL AND pod_received_by IS NOT NULL
    AND ((pod_method = 'photo' AND cardinality(pod_photo_ids) > 0)
      OR (pod_method = 'otp' AND pod_otp_verified))))
  AND (status <> 'cancelled' OR (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL))
);
--> statement-breakpoint
-- seller-hub.md Q3: Commerce now refuses offers outside a seller's approved categories (S2), so
-- sellers that sold before approvals existed (R1-11's anchor sellers) keep what they sell: a
-- one-off grant, as the system, of the category of every active offer. A row Ops or the seller
-- already decided (requested, rejected, withdrawn, revoked) is left as it is. Audited per grant.
WITH granted AS (
  INSERT INTO network_seller_categories (org_id, category_id, status, note, decision_note,
    requested_by, requested_at, decided_by, decided_at, created_at, updated_at)
  SELECT DISTINCT o.seller_org_id, p.category_id, 'approved', NULL,
    'Approved when category approvals began: the seller already sold here (seller-hub.md Q3).',
    'system', now(), 'system', now(), now(), now()
  FROM commerce_price_items o
  JOIN catalogue_variants v ON v.id = o.variant_id
  JOIN catalogue_products p ON p.id = v.product_id
  JOIN network_parties n ON n.org_id = o.seller_org_id
  WHERE o.status = 'active'
  ON CONFLICT (org_id, category_id) DO NOTHING
  RETURNING org_id, category_id
)
INSERT INTO audit_log (id, actor_type, actor_id, action, aggregate_type, aggregate_id, after,
  created_at)
SELECT 'aud_' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 26)), 'system', NULL,
  'network.seller_category.approved', 'network_seller_category', org_id || ':' || category_id,
  jsonb_build_object('categoryId', category_id, 'from', NULL, 'to', 'approved',
    'grant', 'existing_offers'),
  now()
FROM granted;