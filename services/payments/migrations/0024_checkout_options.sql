ALTER TABLE "payment_intents" ADD COLUMN "emi_plan" jsonb;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD COLUMN "offer_ref" text;