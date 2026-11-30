-- A later payment into a held hold, and refunds that know which payment to go back to
-- (docs/design/partial-payments.md D4, D5, D9; plan TD-16). Written by hand, as
-- drizzle-kit would write it. Chained on 0036; the lane rechains it at the batch.
--
-- payment_intents.top_up_hold_id: the held hold a top-up adds to (an order's balance into the hold
-- its deposit opened). Such an intent opens no hold of its own. top_up_base_paise: the hold's
-- amount when the top-up was opened; a capture after it has moved funds nothing and is returned.
-- Null on every intent that opens holds.
-- refunds.request_id: the rows of one refund split across a hold's payments carry the first row's
-- id, the first included. Null on every refund that is one row.
-- No personal data is added: ids and amounts. The break kind REFUND_PART_FAILED needs no change
-- here (reconciliation_breaks.kind is free text).
ALTER TABLE "payment_intents" ADD COLUMN "top_up_hold_id" text;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "top_up_base_paise" bigint;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "request_id" text;--> statement-breakpoint
CREATE INDEX "payment_intents_top_up_idx" ON "payment_intents" USING btree ("top_up_hold_id");--> statement-breakpoint
CREATE INDEX "refunds_request_idx" ON "refunds" USING btree ("request_id");
