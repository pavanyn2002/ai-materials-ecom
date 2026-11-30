CREATE TABLE "moodboard_decisions" (
	"share_id" text NOT NULL,
	"item_id" text NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"unit_price_paise" bigint,
	"price_kind" text,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "moodboard_decisions_share_id_item_id_pk" PRIMARY KEY("share_id","item_id"),
	CONSTRAINT "moodboard_decisions_ck" CHECK ("moodboard_decisions"."decision" in ('approved', 'rejected')
        and ("moodboard_decisions"."comment" is null or char_length("moodboard_decisions"."comment") between 1 and 500)
        and ("moodboard_decisions"."unit_price_paise" is null) = ("moodboard_decisions"."price_kind" is null))
);
--> statement-breakpoint
CREATE TABLE "moodboard_shares" (
	"id" text PRIMARY KEY NOT NULL,
	"board_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"contact_kind" text NOT NULL,
	"contact_hmac" text NOT NULL,
	"contact_hint" text NOT NULL,
	"city" text NOT NULL,
	"pincode" text,
	"buyer_org_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"first_opened_at" timestamp with time zone,
	"converted_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "moodboard_shares_ck" CHECK ("moodboard_shares"."contact_kind" in ('phone', 'email'))
);
--> statement-breakpoint
ALTER TABLE "moodboard_items" ADD COLUMN "quantity" integer;--> statement-breakpoint
ALTER TABLE "moodboard_items" ADD COLUMN "spec" text;--> statement-breakpoint
ALTER TABLE "moodboards" ADD COLUMN "margin_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "moodboards" ADD COLUMN "show_prices" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "moodboard_decisions" ADD CONSTRAINT "moodboard_decisions_share_id_moodboard_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "moodboard_shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moodboard_decisions" ADD CONSTRAINT "moodboard_decisions_item_id_moodboard_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "moodboard_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moodboard_shares" ADD CONSTRAINT "moodboard_shares_board_id_moodboards_id_fk" FOREIGN KEY ("board_id") REFERENCES "moodboards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moodboard_decisions_item_idx" ON "moodboard_decisions" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "moodboard_shares_token_uq" ON "moodboard_shares" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "moodboard_shares_live_uq" ON "moodboard_shares" USING btree ("board_id") WHERE "moodboard_shares"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "moodboard_items" ADD CONSTRAINT "moodboard_items_ck" CHECK (("moodboard_items"."quantity" is null or "moodboard_items"."quantity" between 1 and 100000)
        and ("moodboard_items"."spec" is null or char_length("moodboard_items"."spec") between 1 and 300));--> statement-breakpoint
ALTER TABLE "moodboards" ADD CONSTRAINT "moodboards_prices_ck" CHECK ("moodboards"."margin_bps" between 0 and 10000 and "moodboards"."show_prices" in ('none', 'client', 'trade'));