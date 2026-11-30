CREATE TABLE "catalogue_product_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"name" text NOT NULL,
	"brand" text,
	"category_id" text,
	"description" text,
	"link" text,
	"status" text NOT NULL,
	"product_id" text,
	"decision_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "catalogue_product_requests_ck" CHECK ("catalogue_product_requests"."status" in ('open', 'added', 'declined') and char_length("catalogue_product_requests"."name") between 3 and 120 and ("catalogue_product_requests"."brand" is null or char_length("catalogue_product_requests"."brand") between 1 and 80) and ("catalogue_product_requests"."description" is null or char_length("catalogue_product_requests"."description") <= 1000) and ("catalogue_product_requests"."link" is null or char_length("catalogue_product_requests"."link") <= 500) and ("catalogue_product_requests"."status" = 'added') = ("catalogue_product_requests"."product_id" is not null) and ("catalogue_product_requests"."status" = 'open') = ("catalogue_product_requests"."decided_at" is null) and ("catalogue_product_requests"."status" <> 'declined' or char_length("catalogue_product_requests"."decision_note") between 3 and 500))
);
--> statement-breakpoint
CREATE TABLE "network_brand_letters" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"brand_name" text NOT NULL,
	"brand_key" text NOT NULL,
	"role" text NOT NULL,
	"state_codes" text[] NOT NULL,
	"file_id" text NOT NULL,
	"issued_on" date NOT NULL,
	"valid_until" date NOT NULL,
	"status" text NOT NULL,
	"status_note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "network_brand_letters_ck" CHECK ("network_brand_letters"."role" in ('distributor', 'dealer') and "network_brand_letters"."status" in ('pending', 'verified', 'rejected', 'revoked', 'withdrawn') and cardinality("network_brand_letters"."state_codes") between 1 and 38 and char_length("network_brand_letters"."brand_name") between 2 and 80 and "network_brand_letters"."brand_key" = lower("network_brand_letters"."brand_name") and "network_brand_letters"."issued_on" <= "network_brand_letters"."valid_until" and ("network_brand_letters"."status_note" is null or char_length("network_brand_letters"."status_note") between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD COLUMN "merged_into_id" text;--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD COLUMN "merged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD COLUMN "merged_by" text;--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "replaces_checkout_id" text;--> statement-breakpoint
ALTER TABLE "catalogue_product_requests" ADD CONSTRAINT "catalogue_product_requests_category_id_catalogue_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "catalogue_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_product_requests" ADD CONSTRAINT "catalogue_product_requests_product_id_catalogue_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "catalogue_products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_brand_letters" ADD CONSTRAINT "network_brand_letters_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalogue_product_requests_queue_idx" ON "catalogue_product_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "catalogue_product_requests_customer_idx" ON "catalogue_product_requests" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "network_brand_letters_live_uq" ON "network_brand_letters" USING btree ("org_id","brand_key") WHERE "network_brand_letters"."status" in ('pending', 'verified');--> statement-breakpoint
CREATE INDEX "network_brand_letters_queue_idx" ON "network_brand_letters" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "network_brand_letters_brand_idx" ON "network_brand_letters" USING btree ("brand_key","status");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_checkouts_replaces_uq" ON "commerce_checkouts" USING btree ("replaces_checkout_id") WHERE "commerce_checkouts"."replaces_checkout_id" is not null;--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD CONSTRAINT "catalogue_products_merged_ck" CHECK (("catalogue_products"."merged_into_id" is null) = ("catalogue_products"."merged_at" is null) and ("catalogue_products"."merged_into_id" is null) = ("catalogue_products"."merged_by" is null) and ("catalogue_products"."merged_into_id" is null or ("catalogue_products"."status" = 'archived' and "catalogue_products"."merged_into_id" <> "catalogue_products"."id")));--> statement-breakpoint
-- FG-13 (buyer-extras.md DL13, D12): a merge moves a duplicate's variants to the product kept,
-- inside its own transaction only (`catalogue.merge` set local); a SKU still never changes, and no
-- other write may move a variant.
CREATE OR REPLACE FUNCTION catalogue_variant_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.sku <> OLD.sku
    OR (NEW.product_id <> OLD.product_id AND coalesce(current_setting('catalogue.merge', true), '') <> 'on') THEN
    RAISE EXCEPTION 'a variant keeps its product and SKU' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- FG-13 (buyer-extras.md DL13, D12): in a merge's transaction alone, an offer of a duplicate's
-- variant moves to its twin; it keeps its seller, location and city, and nothing else moves it.
CREATE OR REPLACE FUNCTION commerce_offer_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  place commerce_locations%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'offers are withdrawn, not deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.seller_org_id <> OLD.seller_org_id
    OR (NEW.variant_id <> OLD.variant_id AND coalesce(current_setting('catalogue.merge', true), '') <> 'on')
    OR NEW.location_id IS DISTINCT FROM OLD.location_id
    OR NEW.city <> OLD.city) THEN
    RAISE EXCEPTION 'an offer keeps its seller, variant, location and city' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.location_id IS NOT NULL THEN
    SELECT * INTO place FROM commerce_locations WHERE id = NEW.location_id;
    IF place.seller_org_id <> NEW.seller_org_id OR lower(place.city) <> lower(NEW.city) THEN
      RAISE EXCEPTION 'a located offer is its location''s seller''s, in its city' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
