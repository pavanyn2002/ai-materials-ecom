CREATE TABLE "commerce_locations" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text NOT NULL,
	"status" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_locations_ck" CHECK ("commerce_locations"."status" in ('active', 'closed') and "commerce_locations"."pincode" ~ '^[1-9][0-9]{5}$' and "commerce_locations"."state_code" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "commerce_stock_movements" (
	"id" text PRIMARY KEY NOT NULL,
	"offer_id" text NOT NULL,
	"kind" text NOT NULL,
	"on_hand_delta" integer NOT NULL,
	"reserved_delta" integer NOT NULL,
	"on_hand_after" integer NOT NULL,
	"reserved_after" integer NOT NULL,
	"reservation_id" text,
	"source" text NOT NULL,
	"actor_type" text,
	"actor_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_stock_movements_ck" CHECK ("commerce_stock_movements"."kind" in ('set', 'reserved', 'released', 'sold') and "commerce_stock_movements"."source" in ('sync', 'edit', 'checkout', 'expiry') and "commerce_stock_movements"."on_hand_after" >= 0 and "commerce_stock_movements"."reserved_after" >= 0)
);
--> statement-breakpoint
CREATE TABLE "commerce_stock_reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"offer_id" text NOT NULL,
	"ref" text NOT NULL,
	"quantity" integer NOT NULL,
	"counted" boolean NOT NULL,
	"status" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_stock_reservations_ref_unique" UNIQUE("ref"),
	CONSTRAINT "commerce_stock_reservations_ck" CHECK ("commerce_stock_reservations"."quantity" > 0 and "commerce_stock_reservations"."status" in ('held', 'released', 'sold'))
);
--> statement-breakpoint
DROP INDEX "commerce_price_items_uq";--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "location_id" text;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "mrp_paise" bigint;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "max_quantity" integer;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "lead_days" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_tracked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_on_hand" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "stock_reserved" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "low_stock_threshold" integer;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD COLUMN "low_stock_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_stock_reservations" ADD CONSTRAINT "commerce_stock_reservations_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_locations_code_uq" ON "commerce_locations" USING btree ("seller_org_id","code");--> statement-breakpoint
CREATE INDEX "commerce_stock_movements_offer_idx" ON "commerce_stock_movements" USING btree ("offer_id","created_at");--> statement-breakpoint
CREATE INDEX "commerce_stock_reservations_due_idx" ON "commerce_stock_reservations" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD CONSTRAINT "commerce_price_items_location_id_commerce_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "commerce_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_items_location_uq" ON "commerce_price_items" USING btree ("seller_org_id","variant_id","location_id") WHERE "commerce_price_items"."location_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_price_items_seller_idx" ON "commerce_price_items" USING btree ("seller_org_id","location_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_items_uq" ON "commerce_price_items" USING btree ("seller_org_id","variant_id",lower("city")) WHERE "commerce_price_items"."location_id" is null;--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD CONSTRAINT "commerce_price_items_offer_ck" CHECK ("commerce_price_items"."stock_reserved" >= 0 and "commerce_price_items"."stock_reserved" <= "commerce_price_items"."stock_on_hand" and "commerce_price_items"."lead_days" between 0 and 60 and ("commerce_price_items"."max_quantity" is null or "commerce_price_items"."max_quantity" >= "commerce_price_items"."min_quantity") and ("commerce_price_items"."mrp_paise" is null or "commerce_price_items"."mrp_paise" > 0) and ("commerce_price_items"."low_stock_threshold" is null or "commerce_price_items"."low_stock_threshold" >= 0) and ("commerce_price_items"."stock_tracked" or ("commerce_price_items"."stock_on_hand" = 0 and "commerce_price_items"."stock_reserved" = 0 and "commerce_price_items"."low_stock_threshold" is null)));--> statement-breakpoint
-- Offers' guards (docs/design/offers.md O1, O3): a location keeps its seller, code and city and is
-- closed, never deleted; an offer keeps its seller, variant, location and city, is withdrawn,
-- never deleted (orders keep its id), and a located offer is its location's seller's, in its
-- city; the stock movement log is append-only.
CREATE FUNCTION commerce_location_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'locations are closed, not deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.seller_org_id <> OLD.seller_org_id OR NEW.code <> OLD.code OR NEW.city <> OLD.city THEN
    RAISE EXCEPTION 'a location keeps its seller, code and city' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_locations_fixed BEFORE UPDATE OR DELETE ON commerce_locations
  FOR EACH ROW EXECUTE FUNCTION commerce_location_fixed();
--> statement-breakpoint
CREATE FUNCTION commerce_offer_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  place commerce_locations%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'offers are withdrawn, not deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.seller_org_id <> OLD.seller_org_id
    OR NEW.variant_id <> OLD.variant_id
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
--> statement-breakpoint
CREATE TRIGGER commerce_price_items_fixed BEFORE INSERT OR UPDATE OR DELETE ON commerce_price_items
  FOR EACH ROW EXECUTE FUNCTION commerce_offer_fixed();
--> statement-breakpoint
CREATE FUNCTION commerce_movement_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock movements are append-only' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_stock_movements_append_only BEFORE UPDATE OR DELETE ON commerce_stock_movements
  FOR EACH ROW EXECUTE FUNCTION commerce_movement_append_only();
