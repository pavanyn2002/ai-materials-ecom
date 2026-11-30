-- Invoice, purchase order and receipt matching, and reviewed quotation and invoice extraction
-- (docs/design/invoice-matching.md; plan TD-15). Written by hand, as drizzle-kit would
-- write it. Chained on TD-13's 0188 at the batch.
--
-- commerce_order_exceptions: the kind `invoice_mismatch` (M12), with every kind of 0186.
-- commerce_supplier_documents: a supplier's invoice or credit note on an order, or a dealer's
-- quotation, as a side recorded it with its file, and the AI reading it was drafted from (M6, M9).
-- A draft until confirmed; a confirmed document is never changed but withdrawn (trigger).
-- commerce_document_extractions: the AI's reading of one file, kept as evidence (M9).
-- commerce_invoice_matches: each seller order's latest match with its findings (M12).
-- commerce_match_overrides: an override of one finding for the figures it was decided on, written
-- once (M11, trigger). No personal data beyond member ids.
ALTER TABLE "commerce_order_exceptions" DROP CONSTRAINT "commerce_order_exceptions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold', 'return_response', 'refund_failed', 'handover_disputed', 'payment_mismatch', 'invoice_mismatch') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1);--> statement-breakpoint
CREATE TABLE "commerce_supplier_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"order_id" text,
	"buyer_org_id" text NOT NULL,
	"seller_org_id" text,
	"recorded_side" text NOT NULL,
	"against_id" text,
	"number" text NOT NULL,
	"number_key" text NOT NULL,
	"issued_on" date NOT NULL,
	"valid_until" date,
	"supplier_gstin" text,
	"supplier_name" text,
	"lines" jsonb NOT NULL,
	"freight_paise" bigint,
	"freight_gst_paise" bigint,
	"round_off_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"file_id" text NOT NULL,
	"extraction_id" text,
	"ai_model" text,
	"ai_prompt_version" text,
	"ai_fields" text[],
	"evidence" jsonb,
	"status" text NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone,
	"withdrawn_by" text,
	"withdrawn_at" timestamp with time zone,
	"withdraw_reason" text,
	"request_key" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_supplier_documents_ck" CHECK ("commerce_supplier_documents"."kind" in ('invoice', 'credit_note', 'quotation') and "commerce_supplier_documents"."status" in ('draft', 'confirmed', 'withdrawn') and "commerce_supplier_documents"."recorded_side" in ('buyer', 'supplier') and ("commerce_supplier_documents"."kind" = 'quotation') = ("commerce_supplier_documents"."order_id" is null) and ("commerce_supplier_documents"."kind" = 'quotation' or "commerce_supplier_documents"."seller_org_id" is not null) and ("commerce_supplier_documents"."against_id" is null or "commerce_supplier_documents"."kind" = 'credit_note') and char_length("commerce_supplier_documents"."number") between 1 and 40 and char_length("commerce_supplier_documents"."number_key") between 1 and 40 and jsonb_typeof("commerce_supplier_documents"."lines") = 'array' and jsonb_array_length("commerce_supplier_documents"."lines") between 1 and 100 and "commerce_supplier_documents"."round_off_paise" between -100 and 100 and "commerce_supplier_documents"."total_paise" >= 0 and ("commerce_supplier_documents"."freight_paise" is null or "commerce_supplier_documents"."freight_paise" >= 0) and ("commerce_supplier_documents"."freight_gst_paise" is null or "commerce_supplier_documents"."freight_paise" is not null) and ("commerce_supplier_documents"."supplier_name" is null or char_length("commerce_supplier_documents"."supplier_name") <= 200) and ("commerce_supplier_documents"."valid_until" is null or "commerce_supplier_documents"."kind" = 'quotation') and ("commerce_supplier_documents"."extraction_id" is null) = ("commerce_supplier_documents"."ai_model" is null) and ("commerce_supplier_documents"."extraction_id" is null) = ("commerce_supplier_documents"."ai_prompt_version" is null) and ("commerce_supplier_documents"."status" = 'draft') = ("commerce_supplier_documents"."confirmed_at" is null and "commerce_supplier_documents"."withdrawn_at" is null) and ("commerce_supplier_documents"."confirmed_at" is null) = ("commerce_supplier_documents"."confirmed_by" is null) and ("commerce_supplier_documents"."withdrawn_at" is null) = ("commerce_supplier_documents"."withdrawn_by" is null) and ("commerce_supplier_documents"."status" = 'withdrawn') = ("commerce_supplier_documents"."withdrawn_at" is not null) and ("commerce_supplier_documents"."withdrawn_at" is null) = ("commerce_supplier_documents"."withdraw_reason" is null) and ("commerce_supplier_documents"."withdraw_reason" is null or char_length("commerce_supplier_documents"."withdraw_reason") between 3 and 500) and "commerce_supplier_documents"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_document_extractions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"side" text NOT NULL,
	"kind" text NOT NULL,
	"order_id" text,
	"file_id" text NOT NULL,
	"ai_call_id" text NOT NULL,
	"ai_model" text NOT NULL,
	"ai_prompt_version" text NOT NULL,
	"draft" jsonb NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_document_extractions_ck" CHECK ("commerce_document_extractions"."kind" in ('invoice', 'credit_note', 'quotation') and "commerce_document_extractions"."side" in ('buyer', 'supplier') and ("commerce_document_extractions"."kind" = 'quotation') = ("commerce_document_extractions"."order_id" is null) and jsonb_typeof("commerce_document_extractions"."draft") = 'object')
);
--> statement-breakpoint
CREATE TABLE "commerce_invoice_matches" (
	"order_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"findings" jsonb NOT NULL,
	"holds_payout" boolean NOT NULL,
	"remedy" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_invoice_matches_ck" CHECK ("commerce_invoice_matches"."status" in ('not_applicable', 'awaiting_documents', 'awaiting_receipt', 'matched', 'exceptions') and "commerce_invoice_matches"."remedy" in ('none', 'hold_payout', 'refund_investigation') and "commerce_invoice_matches"."holds_payout" = ("commerce_invoice_matches"."remedy" = 'hold_payout') and jsonb_typeof("commerce_invoice_matches"."findings") = 'array' and "commerce_invoice_matches"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_match_overrides" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"finding_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"code" text NOT NULL,
	"side" text NOT NULL,
	"reason" text NOT NULL,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_match_overrides_ck" CHECK ("commerce_match_overrides"."side" in ('ops', 'buyer') and char_length("commerce_match_overrides"."reason") between 3 and 500 and char_length("commerce_match_overrides"."finding_key") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" ADD CONSTRAINT "commerce_supplier_documents_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" ADD CONSTRAINT "commerce_supplier_documents_against_id_commerce_supplier_documents_id_fk" FOREIGN KEY ("against_id") REFERENCES "commerce_supplier_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_document_extractions" ADD CONSTRAINT "commerce_document_extractions_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_invoice_matches" ADD CONSTRAINT "commerce_invoice_matches_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_match_overrides" ADD CONSTRAINT "commerce_match_overrides_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_documents_number_uq" ON "commerce_supplier_documents" USING btree ("order_id","kind","number_key") WHERE "commerce_supplier_documents"."status" <> 'withdrawn' and "commerce_supplier_documents"."order_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_documents_extraction_uq" ON "commerce_supplier_documents" USING btree ("extraction_id") WHERE "commerce_supplier_documents"."extraction_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_supplier_documents_order_idx" ON "commerce_supplier_documents" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_supplier_documents_seller_number_idx" ON "commerce_supplier_documents" USING btree ("seller_org_id","number_key");--> statement-breakpoint
CREATE INDEX "commerce_supplier_documents_buyer_idx" ON "commerce_supplier_documents" USING btree ("buyer_org_id","kind","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_document_extractions_call_uq" ON "commerce_document_extractions" USING btree ("ai_call_id");--> statement-breakpoint
CREATE INDEX "commerce_document_extractions_file_idx" ON "commerce_document_extractions" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "commerce_invoice_matches_checked_idx" ON "commerce_invoice_matches" USING btree ("checked_at");--> statement-breakpoint
CREATE INDEX "commerce_invoice_matches_holds_idx" ON "commerce_invoice_matches" USING btree ("order_id") WHERE "commerce_invoice_matches"."holds_payout";--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_match_overrides_finding_uq" ON "commerce_match_overrides" USING btree ("order_id","finding_key","fingerprint");--> statement-breakpoint
-- I3: a confirmed document is fixed but for its withdrawal; a withdrawn one and a draft's
-- identity never change; nothing is deleted (a truncate in tests is not a delete).
CREATE FUNCTION commerce_supplier_documents_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'confirmed_by', 'confirmed_at', 'withdrawn_by', 'withdrawn_at', 'withdraw_reason', 'version', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a supplier document is kept as written (DELETE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving)
     OR OLD.status = 'withdrawn'
     OR (OLD.status = 'confirmed' AND (NEW.status <> 'withdrawn' OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by)) THEN
    RAISE EXCEPTION 'a supplier document is kept as written (UPDATE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_supplier_documents_kept BEFORE UPDATE OR DELETE ON commerce_supplier_documents
  FOR EACH ROW EXECUTE FUNCTION commerce_supplier_documents_kept();
--> statement-breakpoint
CREATE FUNCTION commerce_match_overrides_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a match override is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_match_overrides_kept BEFORE UPDATE OR DELETE ON commerce_match_overrides
  FOR EACH ROW EXECUTE FUNCTION commerce_match_overrides_kept();
