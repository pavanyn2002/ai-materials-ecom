-- Lines confirmed into carts from voice drafts (docs/design/voice-support.md §4; plan
-- TD-25). Written by hand, as drizzle-kit would write it; snapshot chained on 0196's.
--
-- commerce_voice_confirmations: who confirmed which product and quantity from a voice draft, what
-- the draft had heard, what they had to tick as checked, and the AI call it came from. No words
-- said are kept. Append-only by the code; old rows are deleted by the commerce sweep.
CREATE TABLE "commerce_voice_confirmations" (
	"id" text PRIMARY KEY NOT NULL,
	"customer_id" text NOT NULL,
	"buyer_org_id" text,
	"source" text NOT NULL,
	"language" text NOT NULL,
	"variant_id" text NOT NULL,
	"cart_line_id" text NOT NULL,
	"heard_quantity" integer,
	"quantity" integer NOT NULL,
	"heard_unit" text,
	"selling_unit" text,
	"checks" text[] DEFAULT '{}' NOT NULL,
	"ai_call_id" text NOT NULL,
	"ai_model" text NOT NULL,
	"ai_prompt_version" text NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_voice_confirmations_ck" CHECK ("commerce_voice_confirmations"."source" in ('audio', 'typed') and "commerce_voice_confirmations"."quantity" between 1 and 10000000 and ("commerce_voice_confirmations"."heard_quantity" is null or "commerce_voice_confirmations"."heard_quantity" between 1 and 10000000))
);
--> statement-breakpoint
CREATE INDEX "commerce_voice_confirmations_customer_idx" ON "commerce_voice_confirmations" USING btree ("customer_id","confirmed_at");--> statement-breakpoint
CREATE INDEX "commerce_voice_confirmations_at_idx" ON "commerce_voice_confirmations" USING btree ("confirmed_at");
