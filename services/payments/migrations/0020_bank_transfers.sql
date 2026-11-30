CREATE TABLE "bank_transfer_credits" (
	"id" text PRIMARY KEY NOT NULL,
	"intent_id" text NOT NULL,
	"provider_payment_ref" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"applied_paise" bigint DEFAULT 0 NOT NULL,
	"entry_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "bank_transfer_credits_provider_payment_ref_unique" UNIQUE("provider_payment_ref"),
	CONSTRAINT "bank_transfer_credits_ck" CHECK ("bank_transfer_credits"."amount_paise" > 0 and "bank_transfer_credits"."applied_paise" >= 0 and "bank_transfer_credits"."applied_paise" <= "bank_transfer_credits"."amount_paise")
);
--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "method_requested" text DEFAULT 'checkout' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "paid_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "va_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bank_transfer_credits" ADD CONSTRAINT "bank_transfer_credits_intent_id_payment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "payment_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transfer_credits_intent_idx" ON "bank_transfer_credits" USING btree ("intent_id");