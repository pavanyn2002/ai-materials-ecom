-- GSTR-2B reconciliation (docs/design/gstr2b-reconciliation.md §3; FG-29).
--
-- commerce_gstr2b_imports: a business's imports of its GSTR-2B per tax period (G-I1 to G-I5).
-- commerce_gstr2b_entries: the documents read from each import.
-- commerce_gstr2b_follow_ups: notes beside the result's items (G-F1).
-- All three are kept as written (triggers, G2, G5): a new import or follow-up is a new row.
CREATE TABLE "commerce_gstr2b_entries" (
	"import_id" text NOT NULL,
	"entry_no" integer NOT NULL,
	"section" text NOT NULL,
	"doc_type" text NOT NULL,
	"supplier_gstin" text NOT NULL,
	"supplier_name" text,
	"number" text NOT NULL,
	"number_key" text NOT NULL,
	"doc_date" date NOT NULL,
	"original_number" text,
	"original_date" date,
	"invoice_type" text,
	"place_of_supply" text,
	"reverse_charge" boolean NOT NULL,
	"itc_availability" text,
	"itc_reason" text,
	"value_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"igst_paise" bigint NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"cess_paise" bigint NOT NULL,
	"supplier_period" text,
	"supplier_filed_on" date,
	"value_mismatch" boolean NOT NULL,
	CONSTRAINT "commerce_gstr2b_entries_import_id_entry_no_pk" PRIMARY KEY("import_id","entry_no"),
	CONSTRAINT "commerce_gstr2b_entries_ck" CHECK ("commerce_gstr2b_entries"."entry_no" >= 1 and "commerce_gstr2b_entries"."section" in ('b2b', 'b2ba', 'cdnr', 'cdnra') and "commerce_gstr2b_entries"."doc_type" in ('invoice', 'credit_note', 'debit_note') and "commerce_gstr2b_entries"."supplier_gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$' and char_length("commerce_gstr2b_entries"."number") between 1 and 40 and char_length("commerce_gstr2b_entries"."number_key") between 1 and 80 and ("commerce_gstr2b_entries"."itc_availability" is null or "commerce_gstr2b_entries"."itc_availability" in ('Y', 'N', 'T')) and "commerce_gstr2b_entries"."taxable_paise" >= 0 and "commerce_gstr2b_entries"."igst_paise" >= 0 and "commerce_gstr2b_entries"."cgst_paise" >= 0 and "commerce_gstr2b_entries"."sgst_paise" >= 0 and "commerce_gstr2b_entries"."cess_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "commerce_gstr2b_follow_ups" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"period" text NOT NULL,
	"item_key" text NOT NULL,
	"outcome" text NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "commerce_gstr2b_follow_ups_ck" CHECK ("commerce_gstr2b_follow_ups"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and char_length("commerce_gstr2b_follow_ups"."item_key") between 1 and 200 and "commerce_gstr2b_follow_ups"."outcome" in ('matched', 'mismatch', 'in_2b_only', 'in_books_only') and "commerce_gstr2b_follow_ups"."status" in ('followed_up', 'accepted') and ("commerce_gstr2b_follow_ups"."note" is null or char_length("commerce_gstr2b_follow_ups"."note") between 1 and 500))
);
--> statement-breakpoint
CREATE TABLE "commerce_gstr2b_imports" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"period" text NOT NULL,
	"gstin" text NOT NULL,
	"format" text NOT NULL,
	"parser_version" text NOT NULL,
	"file_names" text[] NOT NULL,
	"generated_on" date,
	"entries_count" integer NOT NULL,
	"totals" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"warnings_count" integer NOT NULL,
	"imported_by" text NOT NULL,
	"imported_at" timestamp with time zone NOT NULL,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "commerce_gstr2b_imports_ck" CHECK ("commerce_gstr2b_imports"."period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and "commerce_gstr2b_imports"."gstin" ~ '^[0-9]{2}[A-Z0-9]{13}$' and "commerce_gstr2b_imports"."format" in ('json', 'csv') and "commerce_gstr2b_imports"."entries_count" >= 0 and "commerce_gstr2b_imports"."warnings_count" >= 0 and jsonb_typeof("commerce_gstr2b_imports"."totals") = 'object' and jsonb_typeof("commerce_gstr2b_imports"."warnings") = 'array' and cardinality("commerce_gstr2b_imports"."file_names") between 1 and 6)
);
--> statement-breakpoint
ALTER TABLE "commerce_gstr2b_entries" ADD CONSTRAINT "commerce_gstr2b_entries_import_id_commerce_gstr2b_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "commerce_gstr2b_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_gstr2b_follow_ups_item_idx" ON "commerce_gstr2b_follow_ups" USING btree ("buyer_org_id","period","item_key","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_gstr2b_follow_ups_key_uq" ON "commerce_gstr2b_follow_ups" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_gstr2b_imports_period_idx" ON "commerce_gstr2b_imports" USING btree ("buyer_org_id","period","imported_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_gstr2b_imports_key_uq" ON "commerce_gstr2b_imports" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
-- G2, G5: an import, its documents and a follow-up are kept as written.
CREATE FUNCTION commerce_gstr2b_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'GSTR-2B records are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_gstr2b_imports_kept BEFORE UPDATE OR DELETE ON commerce_gstr2b_imports
  FOR EACH ROW EXECUTE FUNCTION commerce_gstr2b_kept();
--> statement-breakpoint
CREATE TRIGGER commerce_gstr2b_entries_kept BEFORE UPDATE OR DELETE ON commerce_gstr2b_entries
  FOR EACH ROW EXECUTE FUNCTION commerce_gstr2b_kept();
--> statement-breakpoint
CREATE TRIGGER commerce_gstr2b_follow_ups_kept BEFORE UPDATE OR DELETE ON commerce_gstr2b_follow_ups
  FOR EACH ROW EXECUTE FUNCTION commerce_gstr2b_kept();
