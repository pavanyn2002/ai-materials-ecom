CREATE TABLE "commerce_price_items" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"city" text NOT NULL,
	"price_paise" bigint NOT NULL,
	"unit" text NOT NULL,
	"min_quantity" integer NOT NULL,
	"status" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_price_items_ck" CHECK ("commerce_price_items"."price_paise" > 0 and "commerce_price_items"."min_quantity" >= 1 and "commerce_price_items"."status" in ('active', 'withdrawn'))
);
--> statement-breakpoint
CREATE TABLE "materials_list_items" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"note" text,
	"added_by_kind" text NOT NULL,
	"added_by" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "materials_list_items_quantity_ck" CHECK ("materials_list_items"."quantity" between 1 and 100000)
);
--> statement-breakpoint
CREATE TABLE "materials_order_claims" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"description" text NOT NULL,
	"photo_ids" text[] NOT NULL,
	"lines" jsonb NOT NULL,
	"status" text NOT NULL,
	"refund_lines" jsonb,
	"refund_paise" bigint,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"credit_note_id" text,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "materials_order_claims_order_id_unique" UNIQUE("order_id")
);
--> statement-breakpoint
CREATE TABLE "materials_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"site_state_code" text NOT NULL,
	"site_note" text,
	"wanted_by" date,
	"lines" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"amount_paise" bigint NOT NULL,
	"seller_state_code" text NOT NULL,
	"interstate" boolean NOT NULL,
	"pricing_version" integer NOT NULL,
	"priced_at" timestamp with time zone NOT NULL,
	"intent_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"status" text NOT NULL,
	"promised_date" date,
	"confirmed_at" timestamp with time zone,
	"invoice_id" text,
	"invoice_number" text,
	"eway_bill_number" text,
	"vehicle_number" text,
	"dispatched_at" timestamp with time zone,
	"proof_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"received_by" text,
	"delivered_at" timestamp with time zone,
	"release_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" text,
	"credit_note_id" text,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "materials_orders_money_ck" CHECK ("materials_orders"."amount_paise" > 0 and "materials_orders"."gst_paise" >= 0 and "materials_orders"."taxable_paise" > 0 and "materials_orders"."amount_paise" = "materials_orders"."gst_paise" + "materials_orders"."taxable_paise")
);
--> statement-breakpoint
ALTER TABLE "network_parties" ADD COLUMN "registered_address" jsonb;--> statement-breakpoint
ALTER TABLE "materials_order_claims" ADD CONSTRAINT "materials_order_claims_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_items_uq" ON "commerce_price_items" USING btree ("seller_org_id","variant_id",lower("city"));--> statement-breakpoint
CREATE INDEX "commerce_price_items_variant_idx" ON "commerce_price_items" USING btree ("variant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "materials_list_items_open_uq" ON "materials_list_items" USING btree ("project_id","variant_id") WHERE "materials_list_items"."status" = 'open';--> statement-breakpoint
CREATE INDEX "materials_order_claims_status_idx" ON "materials_order_claims" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "materials_orders_customer_idx" ON "materials_orders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "materials_orders_seller_idx" ON "materials_orders" USING btree ("seller_org_id","status");--> statement-breakpoint
CREATE INDEX "materials_orders_status_idx" ON "materials_orders" USING btree ("status","release_at");--> statement-breakpoint
CREATE INDEX "materials_orders_project_idx" ON "materials_orders" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "materials_orders_hold_uq" ON "materials_orders" USING btree ("hold_id");--> statement-breakpoint
-- An order's terms are frozen (docs/design/materials-orders.md C2): who ordered what from whom,
-- for which site, at what price and into which hold never change, and orders are never deleted.
CREATE FUNCTION materials_order_terms_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND NEW.id = OLD.id
    AND NEW.project_id = OLD.project_id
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
CREATE TRIGGER materials_orders_terms_frozen BEFORE UPDATE OR DELETE ON materials_orders
  FOR EACH ROW EXECUTE FUNCTION materials_order_terms_frozen();
--> statement-breakpoint
-- The states and the columns they need (§2, §3): above ₹50,000 nothing leaves without an e-way
-- bill number (C4), nothing leaves without the seller's invoice, and a delivery has its proof and
-- its release time (C5).
ALTER TABLE materials_orders ADD CONSTRAINT materials_orders_ck CHECK (
  status IN ('pending_payment', 'paid', 'confirmed', 'dispatched', 'delivered', 'claimed',
    'released', 'refunding', 'refunded', 'cancelled')
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'seller', 'staff', 'system'))
  AND site_state_code ~ '^[0-9]{2}$'
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100
  AND (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$')
  AND (status NOT IN ('confirmed', 'dispatched', 'delivered', 'claimed', 'released')
    OR (promised_date IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('dispatched', 'delivered', 'claimed', 'released')
    OR (invoice_id IS NOT NULL AND invoice_number IS NOT NULL AND dispatched_at IS NOT NULL
      AND (amount_paise <= 5000000 OR eway_bill_number IS NOT NULL)))
  AND (status NOT IN ('delivered', 'claimed', 'released')
    OR (cardinality(proof_photo_ids) > 0 AND delivered_at IS NOT NULL AND release_at IS NOT NULL
      AND received_by IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE materials_order_claims ADD CONSTRAINT materials_order_claims_ck CHECK (
  status IN ('open', 'rejected', 'accepted', 'refunded', 'settled')
  AND cardinality(photo_ids) > 0
  AND (status = 'open' OR decided_at IS NOT NULL)
  AND (status NOT IN ('accepted', 'refunded', 'settled')
    OR (refund_lines IS NOT NULL AND refund_paise > 0))
  AND (status <> 'settled' OR (credit_note_id IS NOT NULL AND settled_at IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE commerce_price_items ADD CONSTRAINT commerce_price_items_unit_ck CHECK (
  unit IN ('NOS', 'PCS', 'BOX', 'BAG', 'ROL', 'SET', 'LTR', 'KGS', 'SQF', 'SQM', 'MTR')
);