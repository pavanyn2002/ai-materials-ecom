CREATE TABLE "pricing_rate_cards" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_kind" text NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"city" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"card_id" text NOT NULL,
	"work_item_id" text NOT NULL,
	"rate_paise" bigint NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pricing_rates" ADD CONSTRAINT "pricing_rates_card_id_pricing_rate_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "pricing_rate_cards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pricing_rates_key_uq" ON "pricing_rates" USING btree ("card_id","work_item_id","effective_from");