-- Checkout recovery (docs/design/marketplace-orders.md section 11; plan TD-07). Written by
-- hand, as drizzle-kit would write it; its snapshot follows 0177's.
--
-- commerce_checkout_recoveries: the durable record of a paid seller order (materials_orders) that
-- Commerce could not fulfil as paid: `stock_short` (its payment's event came after the stock hold
-- lapsed and the stock could not be taken again; the system cancels and refunds it) and
-- `payment_unmatched` (Payments holds a hold the order cannot take; Ops review it). One row per
-- order and kind, written in the transaction that applied Payments' event.
--
-- commerce_checkouts gains payment_asked_at (when Payments was last asked about a checkout still
-- waiting after its time to pay; the checkout's frozen terms are untouched) and a partial index
-- of the checkouts waiting for payment by when their time to pay ended, which the recovery sweep
-- reads.
--
-- Settings commerce.checkout.stock_hold_grace_minutes and commerce.checkout.recovery.* are code
-- defaults (checkout-recovery-settings.ts); no new permission, no config row.
CREATE TABLE "commerce_checkout_recoveries" (
	"order_id" text NOT NULL,
	"kind" text NOT NULL,
	"checkout_id" text NOT NULL,
	"status" text NOT NULL,
	"detail" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"tried_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"note" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_checkout_recoveries_pk" PRIMARY KEY("order_id","kind"),
	CONSTRAINT "commerce_checkout_recoveries_ck" CHECK ("commerce_checkout_recoveries"."kind" in ('stock_short', 'payment_unmatched') and "commerce_checkout_recoveries"."status" in ('open', 'recovered', 'review', 'closed') and "commerce_checkout_recoveries"."attempts" >= 0 and ("commerce_checkout_recoveries"."status" <> 'closed' or ("commerce_checkout_recoveries"."resolved_by" is not null and "commerce_checkout_recoveries"."note" is not null)) and ("commerce_checkout_recoveries"."note" is null or char_length("commerce_checkout_recoveries"."note") between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "commerce_checkout_recoveries" ADD CONSTRAINT "commerce_checkout_recoveries_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_checkout_recoveries_due_idx" ON "commerce_checkout_recoveries" USING btree ("status","tried_at");--> statement-breakpoint
ALTER TABLE "commerce_checkouts" ADD COLUMN "payment_asked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "commerce_checkouts_pending_idx" ON "commerce_checkouts" USING btree ("expires_at") WHERE "commerce_checkouts"."status" = 'pending_payment';
