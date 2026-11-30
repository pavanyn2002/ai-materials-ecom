ALTER TABLE "holds" ADD CONSTRAINT "holds_amounts_ck" CHECK (amount_paise > 0 and refunded_paise between 0 and amount_paise);--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_amount_ck" CHECK (amount_paise > 0);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_ck" CHECK (amount_paise > 0);