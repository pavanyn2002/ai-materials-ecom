-- Restock suggestions' draft purchases (docs/design/restock-suggestions.md; plan TD-22).
--
-- commerce_restock_drafts: the products and units a supplier means to order from its own
-- supplier, started from suggestions and edited by a person, then marked placed, closed or
-- discarded. A record only: nothing is bought or moved in stock. Each line (jsonb) keeps the
-- suggestion and the figures it came from. Written by drizzle-kit, less its unrelated statements;
-- snapshot chained on 0194's (the lane rechains it at the batch).
CREATE TABLE "commerce_restock_drafts" (
	"id" text PRIMARY KEY NOT NULL,
	"seller_org_id" text NOT NULL,
	"status" text NOT NULL,
	"supplier_name" text,
	"reference" text,
	"note" text,
	"lines" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"placed_by" text,
	"placed_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"discarded_by" text,
	"discarded_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_restock_drafts_ck" CHECK ("commerce_restock_drafts"."status" in ('draft', 'placed', 'closed', 'discarded') and jsonb_typeof("commerce_restock_drafts"."lines") = 'array' and jsonb_array_length("commerce_restock_drafts"."lines") between 1 and 200 and ("commerce_restock_drafts"."supplier_name" is null or char_length("commerce_restock_drafts"."supplier_name") between 1 and 120) and ("commerce_restock_drafts"."reference" is null or char_length("commerce_restock_drafts"."reference") between 1 and 60) and ("commerce_restock_drafts"."note" is null or char_length("commerce_restock_drafts"."note") between 1 and 500) and "commerce_restock_drafts"."version" >= 1),
	CONSTRAINT "commerce_restock_drafts_steps_ck" CHECK (("commerce_restock_drafts"."placed_at" is null) = ("commerce_restock_drafts"."placed_by" is null) and ("commerce_restock_drafts"."closed_at" is null) = ("commerce_restock_drafts"."closed_by" is null) and ("commerce_restock_drafts"."discarded_at" is null) = ("commerce_restock_drafts"."discarded_by" is null) and ("commerce_restock_drafts"."status" = 'closed') = ("commerce_restock_drafts"."closed_at" is not null) and ("commerce_restock_drafts"."status" = 'discarded') = ("commerce_restock_drafts"."discarded_at" is not null) and ("commerce_restock_drafts"."status" <> 'draft' or "commerce_restock_drafts"."placed_at" is null) and ("commerce_restock_drafts"."status" not in ('placed', 'closed') or "commerce_restock_drafts"."placed_at" is not null))
);
--> statement-breakpoint
CREATE INDEX "commerce_restock_drafts_seller_idx" ON "commerce_restock_drafts" USING btree ("seller_org_id","status","created_at");
