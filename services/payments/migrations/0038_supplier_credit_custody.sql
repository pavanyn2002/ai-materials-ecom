-- A hold in the supplier's custody that holds no money (docs/design/supplier-credit.md D1, SC1;
-- TD-17). Written by hand, as drizzle-kit would write it. Chained on 0037.
--
-- holds.custody gains `supplier_credit`: an order the supplier lets its buyer pay later has a hold
-- that is held from the moment its intent is settled, with no ledger posting, payout or aggregator
-- call, so its invoice, credit notes, disputes, release and refund work as any order's.
-- payment_intents.method_requested gains `supplier_credit`: such an intent opens no aggregator
-- order and is settled by the caller after the checkout commits.
-- No personal data is added: the values are two words of two existing columns.
ALTER TABLE "holds" DROP CONSTRAINT "holds_custody_ck";--> statement-breakpoint
ALTER TABLE "payment_intents" DROP CONSTRAINT "payment_intents_method_ck";--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_custody_ck" CHECK (custody in ('pa', 'escrow_bank', 'supplier_credit'));--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_method_ck" CHECK (method_requested in ('checkout', 'bank_transfer', 'bank_escrow', 'supplier_credit') and paid_paise >= 0 and paid_paise <= amount_paise);
