-- Offers' price history (docs/design/consumer-protection-2026.md CP6, §3; plan TC-01).
-- Written by hand, as drizzle-kit would write it; its snapshot follows 0165's.
--
-- commerce_offer_prices: one row per offer on its creation and on each change of its price (per
-- unit, excluding GST), its MRP or whether it is on sale (active, not taken down by Ops, its
-- location open), in the changing transaction. The prior ("was") price the product page shows is
-- the lowest earlier price the offer was on sale at in the last commerce.prior_price.window_days
-- days: a price set while it could not be bought never counts. Append-only: a trigger refuses any
-- change or deletion. Every existing offer is seeded with one row, its price, MRP and on-sale
-- state now at its updated_at (the best record there is of when it took them); the seeded id
-- reuses the offer's own ULID. The settings commerce.prior_price.basis and
-- .window_days (commercial, the lawyer's to confirm) take their registry defaults, so no row is
-- seeded for them.
CREATE TABLE "commerce_offer_prices" (
	"id" text PRIMARY KEY NOT NULL,
	"offer_id" text NOT NULL,
	"price_paise" bigint NOT NULL,
	"mrp_paise" bigint,
	"on_sale" boolean NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_offer_prices_ck" CHECK ("commerce_offer_prices"."price_paise" > 0 and ("commerce_offer_prices"."mrp_paise" is null or "commerce_offer_prices"."mrp_paise" > 0))
);
--> statement-breakpoint
ALTER TABLE "commerce_offer_prices" ADD CONSTRAINT "commerce_offer_prices_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_offer_prices_offer_idx" ON "commerce_offer_prices" USING btree ("offer_id","recorded_at");--> statement-breakpoint
CREATE FUNCTION commerce_offer_price_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an offer''s price history is append-only' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_offer_prices_append_only BEFORE UPDATE OR DELETE ON commerce_offer_prices
  FOR EACH ROW EXECUTE FUNCTION commerce_offer_price_append_only();
--> statement-breakpoint
INSERT INTO commerce_offer_prices (id, offer_id, price_paise, mrp_paise, on_sale, recorded_at)
SELECT 'cop_' || substr(o.id, 5), o.id, o.price_paise, o.mrp_paise,
  o.status = 'active' AND o.blocked_at IS NULL AND (o.location_id IS NULL OR l.status = 'active'),
  o.updated_at
FROM commerce_price_items o
LEFT JOIN commerce_locations l ON l.id = o.location_id;
