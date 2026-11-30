-- Branch stock transfers (docs/design/branch-transfers.md; plan TD-21). Written by hand,
-- as drizzle-kit would write it.
--
-- commerce_stock_movements: the kinds transfer_out, transfer_in, transfer_cancelled and
-- transfer_reversed with the source transfer, which names its transfer in ref (B4 to B7).
-- commerce_stock_transfers: one product's units between two addresses of the same seller, on the
-- way, received with damage or a shortfall and why, cancelled, or reversed once. A transfer is
-- never deleted, keeps its seller, product, addresses, offers, units and dispatch, moves forwards
-- only, and keeps each step as recorded (a trigger).
ALTER TABLE "commerce_stock_movements" DROP CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" ADD CONSTRAINT "commerce_stock_movements_ck" CHECK ("commerce_stock_movements"."kind" in ('set', 'reserved', 'released', 'sold', 'restocked', 'received', 'damaged', 'counted', 'transfer_out', 'transfer_in', 'transfer_cancelled', 'transfer_reversed') and "commerce_stock_movements"."source" in ('sync', 'edit', 'checkout', 'expiry', 'cancellation', 'pos', 'pos_return', 'api', 'tally', 'transfer') and "commerce_stock_movements"."on_hand_after" >= 0 and "commerce_stock_movements"."reserved_after" >= 0 and ("commerce_stock_movements"."source" not in ('pos', 'pos_return', 'transfer') or "commerce_stock_movements"."ref" is not null) and (("commerce_stock_movements"."source" = 'transfer') = ("commerce_stock_movements"."kind" in ('transfer_out', 'transfer_in', 'transfer_cancelled', 'transfer_reversed')))) NOT VALID;--> statement-breakpoint
ALTER TABLE "commerce_stock_movements" VALIDATE CONSTRAINT "commerce_stock_movements_ck";--> statement-breakpoint
CREATE TABLE "commerce_stock_transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"from_location_id" text NOT NULL,
	"to_location_id" text NOT NULL,
	"from_offer_id" text NOT NULL,
	"to_offer_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"status" text NOT NULL,
	"reference" text,
	"note" text,
	"dispatched_by" text NOT NULL,
	"dispatched_at" timestamp with time zone NOT NULL,
	"received_quantity" integer,
	"damaged_quantity" integer,
	"short_quantity" integer,
	"receipt_reason" text,
	"received_by" text,
	"received_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"reverse_reason" text,
	"reversed_by" text,
	"reversed_at" timestamp with time zone,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_stock_transfers_ck" CHECK ("commerce_stock_transfers"."status" in ('in_transit', 'received', 'cancelled', 'reversed') and "commerce_stock_transfers"."quantity" > 0 and "commerce_stock_transfers"."from_location_id" <> "commerce_stock_transfers"."to_location_id" and "commerce_stock_transfers"."from_offer_id" <> "commerce_stock_transfers"."to_offer_id" and ("commerce_stock_transfers"."reference" is null or char_length("commerce_stock_transfers"."reference") between 1 and 60) and ("commerce_stock_transfers"."note" is null or char_length("commerce_stock_transfers"."note") between 1 and 500) and "commerce_stock_transfers"."version" >= 1),
	CONSTRAINT "commerce_stock_transfers_receipt_ck" CHECK (("commerce_stock_transfers"."status" in ('received', 'reversed')) = ("commerce_stock_transfers"."received_at" is not null) and ("commerce_stock_transfers"."received_at" is null) = ("commerce_stock_transfers"."received_by" is null) and ("commerce_stock_transfers"."received_at" is null) = ("commerce_stock_transfers"."received_quantity" is null) and ("commerce_stock_transfers"."received_at" is null) = ("commerce_stock_transfers"."damaged_quantity" is null) and ("commerce_stock_transfers"."received_at" is null) = ("commerce_stock_transfers"."short_quantity" is null) and ("commerce_stock_transfers"."received_at" is null or ("commerce_stock_transfers"."received_quantity" >= 0 and "commerce_stock_transfers"."damaged_quantity" >= 0 and "commerce_stock_transfers"."short_quantity" >= 0 and "commerce_stock_transfers"."received_quantity" + "commerce_stock_transfers"."damaged_quantity" + "commerce_stock_transfers"."short_quantity" = "commerce_stock_transfers"."quantity")) and ("commerce_stock_transfers"."receipt_reason" is null or ("commerce_stock_transfers"."received_at" is not null and char_length("commerce_stock_transfers"."receipt_reason") between 3 and 500)) and ("commerce_stock_transfers"."received_at" is null or ("commerce_stock_transfers"."damaged_quantity" = 0 and "commerce_stock_transfers"."short_quantity" = 0) or "commerce_stock_transfers"."receipt_reason" is not null)),
	CONSTRAINT "commerce_stock_transfers_end_ck" CHECK (("commerce_stock_transfers"."status" = 'cancelled') = ("commerce_stock_transfers"."cancelled_at" is not null) and ("commerce_stock_transfers"."cancelled_at" is null) = ("commerce_stock_transfers"."cancelled_by" is null) and ("commerce_stock_transfers"."cancelled_at" is null) = ("commerce_stock_transfers"."cancel_reason" is null) and ("commerce_stock_transfers"."status" = 'reversed') = ("commerce_stock_transfers"."reversed_at" is not null) and ("commerce_stock_transfers"."reversed_at" is null) = ("commerce_stock_transfers"."reversed_by" is null) and ("commerce_stock_transfers"."reversed_at" is null) = ("commerce_stock_transfers"."reverse_reason" is null) and ("commerce_stock_transfers"."cancel_reason" is null or char_length("commerce_stock_transfers"."cancel_reason") between 3 and 500) and ("commerce_stock_transfers"."reverse_reason" is null or char_length("commerce_stock_transfers"."reverse_reason") between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "commerce_stock_transfers" ADD CONSTRAINT "commerce_stock_transfers_from_location_id_commerce_locations_id_fk" FOREIGN KEY ("from_location_id") REFERENCES "commerce_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_stock_transfers" ADD CONSTRAINT "commerce_stock_transfers_to_location_id_commerce_locations_id_fk" FOREIGN KEY ("to_location_id") REFERENCES "commerce_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_stock_transfers" ADD CONSTRAINT "commerce_stock_transfers_from_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("from_offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_stock_transfers" ADD CONSTRAINT "commerce_stock_transfers_to_offer_id_commerce_price_items_id_fk" FOREIGN KEY ("to_offer_id") REFERENCES "commerce_price_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_stock_transfers_seller_idx" ON "commerce_stock_transfers" USING btree ("seller_org_id","status","dispatched_at");--> statement-breakpoint
CREATE INDEX "commerce_stock_transfers_from_idx" ON "commerce_stock_transfers" USING btree ("from_offer_id");--> statement-breakpoint
CREATE INDEX "commerce_stock_transfers_to_idx" ON "commerce_stock_transfers" USING btree ("to_offer_id");--> statement-breakpoint
CREATE FUNCTION commerce_stock_transfer_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock transfers are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  -- What was sent never changes: everything but the state, its three steps and the bookkeeping.
  IF (to_jsonb(NEW) - 'status' - 'received_quantity' - 'damaged_quantity' - 'short_quantity' - 'receipt_reason' - 'received_by' - 'received_at' - 'cancel_reason' - 'cancelled_by' - 'cancelled_at' - 'reverse_reason' - 'reversed_by' - 'reversed_at' - 'version' - 'updated_at')
    IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'received_quantity' - 'damaged_quantity' - 'short_quantity' - 'receipt_reason' - 'received_by' - 'received_at' - 'cancel_reason' - 'cancelled_by' - 'cancelled_at' - 'reverse_reason' - 'reversed_by' - 'reversed_at' - 'version' - 'updated_at') THEN
    RAISE EXCEPTION 'a stock transfer keeps its seller, product, addresses, offers, units and dispatch' USING ERRCODE = 'P0001';
  END IF;
  -- Forwards only: sent, then received or cancelled; a received one reversed once.
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (OLD.status = 'in_transit' AND NEW.status IN ('received', 'cancelled'))
    OR (OLD.status = 'received' AND NEW.status = 'reversed')) THEN
    RAISE EXCEPTION 'a stock transfer moves forwards only (% to %)', OLD.status, NEW.status USING ERRCODE = 'P0001';
  END IF;
  -- A step once recorded is kept as written.
  IF (OLD.received_at IS NOT NULL AND jsonb_build_array(NEW.received_quantity, NEW.damaged_quantity, NEW.short_quantity, NEW.receipt_reason, NEW.received_by, NEW.received_at)
      IS DISTINCT FROM jsonb_build_array(OLD.received_quantity, OLD.damaged_quantity, OLD.short_quantity, OLD.receipt_reason, OLD.received_by, OLD.received_at))
    OR (OLD.cancelled_at IS NOT NULL AND jsonb_build_array(NEW.cancel_reason, NEW.cancelled_by, NEW.cancelled_at)
      IS DISTINCT FROM jsonb_build_array(OLD.cancel_reason, OLD.cancelled_by, OLD.cancelled_at))
    OR (OLD.reversed_at IS NOT NULL AND jsonb_build_array(NEW.reverse_reason, NEW.reversed_by, NEW.reversed_at)
      IS DISTINCT FROM jsonb_build_array(OLD.reverse_reason, OLD.reversed_by, OLD.reversed_at)) THEN
    RAISE EXCEPTION 'a stock transfer keeps each step as recorded' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_stock_transfers_kept BEFORE UPDATE OR DELETE ON commerce_stock_transfers
  FOR EACH ROW EXECUTE FUNCTION commerce_stock_transfer_kept();
