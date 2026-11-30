-- Purchasing ownership (docs/design/purchasing.md P1, P2; boq.md B11; plan TD-02 item 1,
-- the TD-01 audit §4.1, §4.2, owner's decision 2026-11-08). Written by hand, as drizzle-kit would
-- write it; its snapshot follows 0171's.
--
-- commerce_procurement_contexts: a buying organisation's sites and jobs it buys for, owned by the
-- business, with or without a contracted project on the platform (a job's context names the
-- business's own contracted project; a standalone one names none). One open context per name in a
-- business (case-insensitive). Closing one keeps what was bought for it.
--
-- commerce_boq_imports gains buyer_org_id (the business that owns a BOQ; null for a personal BOQ,
-- whose customer_id is its owner; for a business's BOQ customer_id is the member who made it) and
-- procurement_context_id (the business's site it is for; only a business's BOQ has one). Every
-- existing BOQ stays personal: both columns are null on it.
--
-- No setting or config row: the permissions org:purchases:read and :prepare and the purchaser role
-- are Identity's code (roles.ts).
CREATE TABLE "commerce_procurement_contexts" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_procurement_contexts_ck" CHECK ("commerce_procurement_contexts"."kind" in ('standalone', 'project') and "commerce_procurement_contexts"."status" in ('open', 'closed') and ("commerce_procurement_contexts"."kind" = 'project') = ("commerce_procurement_contexts"."project_id" is not null) and char_length("commerce_procurement_contexts"."name") between 1 and 80 and "commerce_procurement_contexts"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD COLUMN "buyer_org_id" text;--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD COLUMN "procurement_context_id" text;--> statement-breakpoint
CREATE INDEX "commerce_procurement_contexts_org_idx" ON "commerce_procurement_contexts" USING btree ("buyer_org_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_procurement_contexts_name_uq" ON "commerce_procurement_contexts" USING btree ("buyer_org_id",lower("name")) WHERE "commerce_procurement_contexts"."status" = 'open';--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD CONSTRAINT "commerce_boq_imports_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_boq_imports_org_idx" ON "commerce_boq_imports" USING btree ("buyer_org_id","created_at") WHERE "commerce_boq_imports"."buyer_org_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_boq_imports_context_idx" ON "commerce_boq_imports" USING btree ("procurement_context_id") WHERE "commerce_boq_imports"."procurement_context_id" is not null;--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" DROP CONSTRAINT "commerce_boq_imports_ck";--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD CONSTRAINT "commerce_boq_imports_ck" CHECK ("commerce_boq_imports"."status" in ('review', 'carted', 'discarded') and "commerce_boq_imports"."source" in ('upload', 'template', 'board') and ("commerce_boq_imports"."source" = 'upload') = ("commerce_boq_imports"."source_ref" is null) and char_length("commerce_boq_imports"."name") between 1 and 80 and jsonb_typeof("commerce_boq_imports"."rows") = 'array' and jsonb_array_length("commerce_boq_imports"."rows") between 1 and 1000 and ("commerce_boq_imports"."status" <> 'carted' or "commerce_boq_imports"."carted_at" is not null) and ("commerce_boq_imports"."expected_rows" is null or "commerce_boq_imports"."expected_rows" between 1 and 1000) and ("commerce_boq_imports"."source_media_id" is null or "commerce_boq_imports"."source" = 'upload') and ("commerce_boq_imports"."procurement_context_id" is null or "commerce_boq_imports"."buyer_org_id" is not null));
