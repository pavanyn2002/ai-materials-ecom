CREATE TABLE "commerce_rfq_bids" (
	"id" text PRIMARY KEY NOT NULL,
	"rfq_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"status" text NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"note" text,
	"lines" jsonb NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_rfq_bids_ck" CHECK ("commerce_rfq_bids"."status" in ('submitted', 'withdrawn', 'accepted', 'lost', 'expired') and jsonb_typeof("commerce_rfq_bids"."lines") = 'array' and jsonb_array_length("commerce_rfq_bids"."lines") >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_rfq_lines" (
	"rfq_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"variant_id" text,
	"category_id" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit" text,
	CONSTRAINT "commerce_rfq_lines_rfq_id_line_no_pk" PRIMARY KEY("rfq_id","line_no"),
	CONSTRAINT "commerce_rfq_lines_ck" CHECK ("commerce_rfq_lines"."quantity" between 1 and 100000 and "commerce_rfq_lines"."line_no" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_rfqs" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"address_id" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text NOT NULL,
	"site_state_code" text NOT NULL,
	"wanted_by" date NOT NULL,
	"note" text,
	"closes_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"checkout_id" text,
	"choices" jsonb,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_rfqs_ck" CHECK ("commerce_rfqs"."status" in ('open', 'ordering', 'ordered', 'cancelled', 'expired') and "commerce_rfqs"."pincode" ~ '^[1-9][0-9]{5}$' and ("commerce_rfqs"."status" not in ('ordering', 'ordered') or "commerce_rfqs"."checkout_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "rfq_id" text;--> statement-breakpoint
ALTER TABLE "commerce_rfq_bids" ADD CONSTRAINT "commerce_rfq_bids_rfq_id_commerce_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "commerce_rfqs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_rfq_lines" ADD CONSTRAINT "commerce_rfq_lines_rfq_id_commerce_rfqs_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "commerce_rfqs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_rfq_bids_seller_uq" ON "commerce_rfq_bids" USING btree ("rfq_id","seller_org_id");--> statement-breakpoint
CREATE INDEX "commerce_rfq_bids_seller_idx" ON "commerce_rfq_bids" USING btree ("seller_org_id","updated_at");--> statement-breakpoint
CREATE INDEX "commerce_rfqs_status_idx" ON "commerce_rfqs" USING btree ("status","closes_at");--> statement-breakpoint
CREATE INDEX "commerce_rfqs_customer_idx" ON "commerce_rfqs" USING btree ("customer_id","created_at");--> statement-breakpoint
-- The RFQ a checkout orders is among its frozen terms (rfqs.md §2).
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
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'checkout terms are frozen (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
