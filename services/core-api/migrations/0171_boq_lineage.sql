-- BOQ provenance, corrections and lineage (docs/design/boq.md B6-B8; plan TD-02, the
-- TD-01 audit §7.2 items 2-8). Written by hand, as drizzle-kit would write it; its snapshot
-- follows 0169's (0170 is TD-08a's: rebase this snapshot's prevId onto 0170's when both land).
--
-- commerce_boq_imports gains expected_rows (an upload's declared total while its batches arrive;
-- null for a BOQ that came whole) and source_media_id (the uploaded file Media keeps as
-- `boq_source`, an upload's only; one BOQ per file, a unique index). Rows themselves are jsonb and gain their source, review flags
-- and conversion working without a column; rows kept before keep their shape.
--
-- commerce_boq_corrections: a buyer's correction of one row's values, the fields changed before
-- and after, who and when. Append-only: a trigger refuses an update, and a deletion while its BOQ
-- is still there; erasing the BOQ (data rights) takes its corrections with it by cascade.
--
-- commerce_cart_sources: a BOQ row's part of a cart line (one row on one line at most; a line may
-- carry rows of several rooms and BOQs). Goes with its line when the line leaves the cart (bought,
-- removed, erased) and with its BOQ; checkout freezes a line's rows into its order line's jsonb.
--
-- Ownership (who owns a BOQ: buyer_org_id, procurement_context_id) waits for the owner's decision
-- (audit §4.1, §4.2); those columns go on commerce_boq_imports only, so neither new table changes.
--
-- The settings commerce.boq.batch_rows, .max_corrections and .source_retention_days take their
-- registry defaults (100 rows, 1,000 corrections, 365 days), so no config row is seeded.
CREATE TABLE "commerce_boq_corrections" (
	"id" text PRIMARY KEY NOT NULL,
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"corrected_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_boq_corrections_ck" CHECK ("commerce_boq_corrections"."row_no" between 1 and 1000 and jsonb_typeof("commerce_boq_corrections"."before") = 'object' and jsonb_typeof("commerce_boq_corrections"."after") = 'object')
);
--> statement-breakpoint
CREATE TABLE "commerce_cart_sources" (
	"boq_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"cart_line_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_cart_sources_boq_id_row_no_pk" PRIMARY KEY("boq_id","row_no"),
	CONSTRAINT "commerce_cart_sources_ck" CHECK ("commerce_cart_sources"."row_no" between 1 and 1000 and "commerce_cart_sources"."quantity" between 1 and 10000000)
);
--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" DROP CONSTRAINT "commerce_boq_imports_ck";--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD COLUMN "expected_rows" integer;--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD COLUMN "source_media_id" text;--> statement-breakpoint
ALTER TABLE "commerce_boq_corrections" ADD CONSTRAINT "commerce_boq_corrections_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_cart_sources" ADD CONSTRAINT "commerce_cart_sources_boq_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_id") REFERENCES "commerce_boq_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_cart_sources" ADD CONSTRAINT "commerce_cart_sources_cart_line_id_commerce_cart_lines_id_fk" FOREIGN KEY ("cart_line_id") REFERENCES "commerce_cart_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_boq_imports_source_media_uq" ON "commerce_boq_imports" USING btree ("source_media_id") WHERE "commerce_boq_imports"."source_media_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_boq_corrections_row_idx" ON "commerce_boq_corrections" USING btree ("boq_id","row_no","corrected_at");--> statement-breakpoint
CREATE INDEX "commerce_cart_sources_line_idx" ON "commerce_cart_sources" USING btree ("cart_line_id");--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD CONSTRAINT "commerce_boq_imports_ck" CHECK ("commerce_boq_imports"."status" in ('review', 'carted', 'discarded') and "commerce_boq_imports"."source" in ('upload', 'template', 'board') and ("commerce_boq_imports"."source" = 'upload') = ("commerce_boq_imports"."source_ref" is null) and char_length("commerce_boq_imports"."name") between 1 and 80 and jsonb_typeof("commerce_boq_imports"."rows") = 'array' and jsonb_array_length("commerce_boq_imports"."rows") between 1 and 1000 and ("commerce_boq_imports"."status" <> 'carted' or "commerce_boq_imports"."carted_at" is not null) and ("commerce_boq_imports"."expected_rows" is null or "commerce_boq_imports"."expected_rows" between 1 and 1000) and ("commerce_boq_imports"."source_media_id" is null or "commerce_boq_imports"."source" = 'upload'));--> statement-breakpoint
-- B7: a correction is kept as made. Its BOQ's deletion (erasure) cascades to it after the BOQ row
-- is gone, so only then may it go.
CREATE FUNCTION commerce_boq_correction_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM commerce_boq_imports b WHERE b.id = OLD.boq_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'a BOQ row''s corrections are append-only (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_boq_corrections_kept BEFORE UPDATE OR DELETE ON commerce_boq_corrections
  FOR EACH ROW EXECUTE FUNCTION commerce_boq_correction_kept();
