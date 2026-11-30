-- Off-platform purchases (docs/design/off-platform-purchases.md §3; FG-23).
--
-- commerce_outside_suppliers: a business's own suppliers outside the platform (O-S1).
-- commerce_outside_purchase_orders: its orders to them, numbered at issue in their own series
-- (commerce_outside_po_series, O-P5).
-- commerce_outside_receipts: what arrived, by line; a correction is a new version; kept as
-- written (trigger, O-R1).
-- commerce_outside_match_overrides: a finding accepted for its figures; written once (O-I3).
-- commerce_outside_payments: payments recorded; only a void moves (trigger, O-M1).
-- Changed: supplier documents, their readings and site stock movements may name an outside
-- order; site stock takes `opening`; budgets the source `outside`; approvals the subject
-- `outside_po`.
CREATE TABLE "commerce_outside_match_overrides" (
	"id" text PRIMARY KEY NOT NULL,
	"purchase_order_id" text NOT NULL,
	"finding_key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"code" text NOT NULL,
	"reason" text NOT NULL,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_outside_match_overrides_ck" CHECK (char_length("commerce_outside_match_overrides"."reason") between 3 and 500 and char_length("commerce_outside_match_overrides"."finding_key") between 1 and 200)
);
--> statement-breakpoint
CREATE TABLE "commerce_outside_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"purchase_order_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"paid_on" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"mode" text NOT NULL,
	"reference" text,
	"tds_section" text NOT NULL,
	"tds_paise" bigint NOT NULL,
	"note" text,
	"status" text NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "commerce_outside_payments_ck" CHECK ("commerce_outside_payments"."amount_paise" > 0 and "commerce_outside_payments"."tds_paise" >= 0 and "commerce_outside_payments"."mode" in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'other') and "commerce_outside_payments"."tds_section" in ('none', '194Q', '194C', 'other') and ("commerce_outside_payments"."tds_section" = 'none') = ("commerce_outside_payments"."tds_paise" = 0) and "commerce_outside_payments"."status" in ('recorded', 'voided') and ("commerce_outside_payments"."status" = 'voided') = ("commerce_outside_payments"."voided_at" is not null) and ("commerce_outside_payments"."voided_at" is null) = ("commerce_outside_payments"."voided_by" is null) and ("commerce_outside_payments"."voided_at" is null) = ("commerce_outside_payments"."void_reason" is null) and ("commerce_outside_payments"."void_reason" is null or char_length("commerce_outside_payments"."void_reason") between 3 and 500) and ("commerce_outside_payments"."note" is null or char_length("commerce_outside_payments"."note") between 1 and 300) and ("commerce_outside_payments"."reference" is null or char_length("commerce_outside_payments"."reference") between 1 and 40))
);
--> statement-breakpoint
CREATE TABLE "commerce_outside_po_series" (
	"buyer_org_id" text NOT NULL,
	"period" text NOT NULL,
	"next_number" integer NOT NULL,
	CONSTRAINT "commerce_outside_po_series_buyer_org_id_period_pk" PRIMARY KEY("buyer_org_id","period")
);
--> statement-breakpoint
CREATE TABLE "commerce_outside_purchase_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"procurement_context_id" text NOT NULL,
	"boq_import_id" text,
	"status" text NOT NULL,
	"number" text,
	"lines" jsonb NOT NULL,
	"freight_paise" bigint NOT NULL,
	"freight_gst_rate_bps" integer NOT NULL,
	"freight_gst_paise" bigint NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"wanted_by" date,
	"terms_note" text,
	"approval_id" text,
	"issued_by" text,
	"issued_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_outside_pos_ck" CHECK ("commerce_outside_purchase_orders"."status" in ('draft', 'issued', 'closed', 'cancelled') and jsonb_typeof("commerce_outside_purchase_orders"."lines") = 'array' and jsonb_array_length("commerce_outside_purchase_orders"."lines") between 1 and 200 and "commerce_outside_purchase_orders"."freight_paise" >= 0 and "commerce_outside_purchase_orders"."freight_gst_rate_bps" between 0 and 10000 and "commerce_outside_purchase_orders"."freight_gst_paise" >= 0 and "commerce_outside_purchase_orders"."taxable_paise" >= 0 and "commerce_outside_purchase_orders"."gst_paise" >= 0 and "commerce_outside_purchase_orders"."total_paise" = "commerce_outside_purchase_orders"."taxable_paise" + "commerce_outside_purchase_orders"."gst_paise" + "commerce_outside_purchase_orders"."freight_paise" + "commerce_outside_purchase_orders"."freight_gst_paise" and ("commerce_outside_purchase_orders"."terms_note" is null or char_length("commerce_outside_purchase_orders"."terms_note") between 1 and 1000) and ("commerce_outside_purchase_orders"."status" in ('issued', 'closed')) <= ("commerce_outside_purchase_orders"."number" is not null and "commerce_outside_purchase_orders"."issued_at" is not null and "commerce_outside_purchase_orders"."issued_by" is not null) and ("commerce_outside_purchase_orders"."status" = 'draft') <= ("commerce_outside_purchase_orders"."number" is null) and ("commerce_outside_purchase_orders"."status" = 'closed') = ("commerce_outside_purchase_orders"."closed_at" is not null) and ("commerce_outside_purchase_orders"."closed_at" is null) = ("commerce_outside_purchase_orders"."closed_by" is null) and ("commerce_outside_purchase_orders"."status" = 'cancelled') = ("commerce_outside_purchase_orders"."cancelled_at" is not null) and ("commerce_outside_purchase_orders"."cancelled_at" is null) = ("commerce_outside_purchase_orders"."cancelled_by" is null) and ("commerce_outside_purchase_orders"."cancel_reason" is null or char_length("commerce_outside_purchase_orders"."cancel_reason") between 3 and 500) and ("commerce_outside_purchase_orders"."close_reason" is null or char_length("commerce_outside_purchase_orders"."close_reason") between 3 and 500) and "commerce_outside_purchase_orders"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_outside_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"purchase_order_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"root_id" text NOT NULL,
	"version" integer NOT NULL,
	"supersedes_id" text,
	"received_at" timestamp with time zone NOT NULL,
	"recorded_by" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"delivery_note" text,
	"vehicle_number" text,
	"lines" jsonb NOT NULL,
	"correction_reason" text,
	"request_key" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "commerce_outside_receipts_ck" CHECK ("commerce_outside_receipts"."version" >= 1 and ("commerce_outside_receipts"."version" = 1) = ("commerce_outside_receipts"."supersedes_id" is null) and ("commerce_outside_receipts"."version" = 1) = ("commerce_outside_receipts"."correction_reason" is null) and ("commerce_outside_receipts"."correction_reason" is null or char_length("commerce_outside_receipts"."correction_reason") between 3 and 500) and jsonb_typeof("commerce_outside_receipts"."lines") = 'array' and jsonb_array_length("commerce_outside_receipts"."lines") between 1 and 200 and ("commerce_outside_receipts"."delivery_note" is null or char_length("commerce_outside_receipts"."delivery_note") between 1 and 60) and ("commerce_outside_receipts"."vehicle_number" is null or char_length("commerce_outside_receipts"."vehicle_number") between 1 and 20))
);
--> statement-breakpoint
CREATE TABLE "commerce_outside_suppliers" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"name" text NOT NULL,
	"gstin" text,
	"pan" text,
	"udyam" text,
	"contact_name" text,
	"phone" text,
	"email" text,
	"address_line" text,
	"city" text NOT NULL,
	"state_code" text NOT NULL,
	"pincode" text,
	"status" text NOT NULL,
	"created_by" text NOT NULL,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_outside_suppliers_ck" CHECK ("commerce_outside_suppliers"."status" in ('active', 'archived') and char_length("commerce_outside_suppliers"."name") between 1 and 200 and ("commerce_outside_suppliers"."gstin" is null or "commerce_outside_suppliers"."gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$') and ("commerce_outside_suppliers"."pan" is null or "commerce_outside_suppliers"."pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$') and ("commerce_outside_suppliers"."udyam" is null or "commerce_outside_suppliers"."udyam" ~ '^UDYAM-[A-Z]{2}-[0-9]{2}-[0-9]{7}$') and ("commerce_outside_suppliers"."pincode" is null or "commerce_outside_suppliers"."pincode" ~ '^[1-9][0-9]{5}$') and "commerce_outside_suppliers"."state_code" ~ '^[0-9]{2}$' and char_length("commerce_outside_suppliers"."city") between 1 and 100 and "commerce_outside_suppliers"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_budget_commitments" DROP CONSTRAINT "commerce_budget_commitments_ck";--> statement-breakpoint
ALTER TABLE "commerce_document_extractions" DROP CONSTRAINT "commerce_document_extractions_ck";--> statement-breakpoint
ALTER TABLE "commerce_purchase_approvals" DROP CONSTRAINT "commerce_purchase_approvals_ck";--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" DROP CONSTRAINT "commerce_site_stock_movements_ck";--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" DROP CONSTRAINT "commerce_supplier_documents_ck";--> statement-breakpoint
ALTER TABLE "commerce_document_extractions" ADD COLUMN "outside_po_id" text;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD COLUMN "outside_po_id" text;--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" ADD COLUMN "outside_po_id" text;--> statement-breakpoint
ALTER TABLE "commerce_outside_match_overrides" ADD CONSTRAINT "commerce_outside_match_overrides_purchase_order_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_payments" ADD CONSTRAINT "commerce_outside_payments_purchase_order_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_payments" ADD CONSTRAINT "commerce_outside_payments_supplier_id_commerce_outside_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "commerce_outside_suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_purchase_orders" ADD CONSTRAINT "commerce_outside_purchase_orders_supplier_id_commerce_outside_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "commerce_outside_suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_purchase_orders" ADD CONSTRAINT "commerce_outside_purchase_orders_procurement_context_id_commerce_procurement_contexts_id_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_purchase_orders" ADD CONSTRAINT "commerce_outside_purchase_orders_boq_import_id_commerce_boq_imports_id_fk" FOREIGN KEY ("boq_import_id") REFERENCES "commerce_boq_imports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_receipts" ADD CONSTRAINT "commerce_outside_receipts_purchase_order_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_outside_receipts" ADD CONSTRAINT "commerce_outside_receipts_supersedes_id_commerce_outside_receipts_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "commerce_outside_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_match_overrides_uq" ON "commerce_outside_match_overrides" USING btree ("purchase_order_id","finding_key","fingerprint");--> statement-breakpoint
CREATE INDEX "commerce_outside_payments_po_idx" ON "commerce_outside_payments" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "commerce_outside_payments_supplier_idx" ON "commerce_outside_payments" USING btree ("supplier_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_payments_key_uq" ON "commerce_outside_payments" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_outside_pos_org_idx" ON "commerce_outside_purchase_orders" USING btree ("buyer_org_id","status","updated_at");--> statement-breakpoint
CREATE INDEX "commerce_outside_pos_supplier_idx" ON "commerce_outside_purchase_orders" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "commerce_outside_pos_site_idx" ON "commerce_outside_purchase_orders" USING btree ("procurement_context_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_pos_number_uq" ON "commerce_outside_purchase_orders" USING btree ("buyer_org_id","number") WHERE "commerce_outside_purchase_orders"."number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_pos_key_uq" ON "commerce_outside_purchase_orders" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_outside_receipts_po_idx" ON "commerce_outside_receipts" USING btree ("purchase_order_id","root_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_receipts_supersedes_uq" ON "commerce_outside_receipts" USING btree ("supersedes_id") WHERE "commerce_outside_receipts"."supersedes_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_receipts_key_uq" ON "commerce_outside_receipts" USING btree ("buyer_org_id","request_key");--> statement-breakpoint
CREATE INDEX "commerce_outside_suppliers_org_idx" ON "commerce_outside_suppliers" USING btree ("buyer_org_id","status","name");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_outside_suppliers_gstin_uq" ON "commerce_outside_suppliers" USING btree ("buyer_org_id","gstin") WHERE "commerce_outside_suppliers"."gstin" is not null and "commerce_outside_suppliers"."status" = 'active';--> statement-breakpoint
ALTER TABLE "commerce_document_extractions" ADD CONSTRAINT "commerce_document_extractions_outside_po_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("outside_po_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_outside_po_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("outside_po_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" ADD CONSTRAINT "commerce_supplier_documents_outside_po_id_commerce_outside_purchase_orders_id_fk" FOREIGN KEY ("outside_po_id") REFERENCES "commerce_outside_purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_site_stock_movements_outside_idx" ON "commerce_site_stock_movements" USING btree ("outside_po_id","line_no") WHERE "commerce_site_stock_movements"."outside_po_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_supplier_documents_outside_number_uq" ON "commerce_supplier_documents" USING btree ("outside_po_id","kind","number_key") WHERE "commerce_supplier_documents"."status" <> 'withdrawn' and "commerce_supplier_documents"."outside_po_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_supplier_documents_outside_idx" ON "commerce_supplier_documents" USING btree ("outside_po_id") WHERE "commerce_supplier_documents"."outside_po_id" is not null;--> statement-breakpoint
ALTER TABLE "commerce_budget_commitments" ADD CONSTRAINT "commerce_budget_commitments_ck" CHECK ("commerce_budget_commitments"."source_kind" in ('approval', 'order', 'outside') and "commerce_budget_commitments"."line_no" >= 1 and "commerce_budget_commitments"."quantity" >= 1 and "commerce_budget_commitments"."amount_paise" >= 0);--> statement-breakpoint
ALTER TABLE "commerce_document_extractions" ADD CONSTRAINT "commerce_document_extractions_ck" CHECK ("commerce_document_extractions"."kind" in ('invoice', 'credit_note', 'quotation') and "commerce_document_extractions"."side" in ('buyer', 'supplier') and ("commerce_document_extractions"."kind" = 'quotation') = ("commerce_document_extractions"."order_id" is null and "commerce_document_extractions"."outside_po_id" is null) and ("commerce_document_extractions"."order_id" is null or "commerce_document_extractions"."outside_po_id" is null) and jsonb_typeof("commerce_document_extractions"."draft") = 'object');--> statement-breakpoint
ALTER TABLE "commerce_purchase_approvals" ADD CONSTRAINT "commerce_purchase_approvals_ck" CHECK ("commerce_purchase_approvals"."status" in ('pending', 'approved', 'rejected', 'withdrawn', 'stale', 'expired', 'used') and "commerce_purchase_approvals"."subject_kind" in ('saved_purchase', 'rfq', 'call_off', 'outside_po') and ("commerce_purchase_approvals"."subject_kind" = 'saved_purchase') = ("commerce_purchase_approvals"."subject_revision" is not null) and ("commerce_purchase_approvals"."subject_revision" is null or "commerce_purchase_approvals"."subject_revision" >= 1) and "commerce_purchase_approvals"."stamp" ~ '^[0-9a-f]{64}$' and jsonb_typeof("commerce_purchase_approvals"."snapshot") = 'object' and "commerce_purchase_approvals"."amount_paise" >= 0 and "commerce_purchase_approvals"."version" >= 1 and "commerce_purchase_approvals"."expires_at" > "commerce_purchase_approvals"."requested_at" and ("commerce_purchase_approvals"."note" is null or char_length("commerce_purchase_approvals"."note") between 1 and 300) and ("commerce_purchase_approvals"."decision_note" is null or char_length("commerce_purchase_approvals"."decision_note") between 1 and 300) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_at" is null)) and (("commerce_purchase_approvals"."decided_by" is null) = ("commerce_purchase_approvals"."decided_as" is null)) and ("commerce_purchase_approvals"."decided_as" is null or "commerce_purchase_approvals"."decided_as" in ('owner', 'delegate')) and ("commerce_purchase_approvals"."status" not in ('approved', 'rejected', 'used') or "commerce_purchase_approvals"."decided_by" is not null) and ("commerce_purchase_approvals"."status" <> 'pending' or "commerce_purchase_approvals"."decided_by" is null) and (("commerce_purchase_approvals"."status" = 'used') = ("commerce_purchase_approvals"."used_checkout_id" is not null)) and (("commerce_purchase_approvals"."used_checkout_id" is null) = ("commerce_purchase_approvals"."used_at" is null)));--> statement-breakpoint
ALTER TABLE "commerce_site_stock_movements" ADD CONSTRAINT "commerce_site_stock_movements_ck" CHECK ("commerce_site_stock_movements"."kind" in ('receipt', 'receipt_correction', 'supplier_return', 'supplier_return_cancelled', 'replacement', 'issue', 'consumption', 'crew_return', 'waste', 'count_gain', 'count_loss', 'count_match', 'transfer_out', 'transfer_in', 'transfer_delivered', 'transfer_loss', 'transfer_cancelled', 'reversal', 'opening') and "commerce_site_stock_movements"."from_bucket" in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and "commerce_site_stock_movements"."to_bucket" in ('supplier', 'available', 'issued', 'in_transit', 'consumed', 'wasted', 'returned', 'lost', 'count', 'site') and "commerce_site_stock_movements"."from_bucket" <> "commerce_site_stock_movements"."to_bucket" and ("commerce_site_stock_movements"."quantity" between 1 and 10000000 or ("commerce_site_stock_movements"."kind" = 'count_match' and "commerce_site_stock_movements"."quantity" = 0)) and ("commerce_site_stock_movements"."order_id" is null and "commerce_site_stock_movements"."outside_po_id" is null) = ("commerce_site_stock_movements"."line_no" is null) and ("commerce_site_stock_movements"."order_id" is null or "commerce_site_stock_movements"."outside_po_id" is null) and ("commerce_site_stock_movements"."kind" = 'issue') = ("commerce_site_stock_movements"."crew" is not null) and ("commerce_site_stock_movements"."crew" is null or char_length("commerce_site_stock_movements"."crew") between 1 and 80) and ("commerce_site_stock_movements"."work_package" is null or char_length("commerce_site_stock_movements"."work_package") between 1 and 80) and ("commerce_site_stock_movements"."reason" is null or "commerce_site_stock_movements"."reason" in ('breakage', 'offcut', 'spoiled', 'theft', 'other')) and ("commerce_site_stock_movements"."note" is null or char_length("commerce_site_stock_movements"."note") between 1 and 500) and ("commerce_site_stock_movements"."kind" = 'reversal') = ("commerce_site_stock_movements"."reverses_id" is not null) and ("commerce_site_stock_movements"."expected" is null) = ("commerce_site_stock_movements"."counted" is null) and ("commerce_site_stock_movements"."counted" is null or ("commerce_site_stock_movements"."counted" >= 0 and "commerce_site_stock_movements"."expected" >= 0)) and ("commerce_site_stock_movements"."request_key" is null) = ("commerce_site_stock_movements"."request_hash" is null));--> statement-breakpoint
ALTER TABLE "commerce_supplier_documents" ADD CONSTRAINT "commerce_supplier_documents_ck" CHECK ("commerce_supplier_documents"."kind" in ('invoice', 'credit_note', 'quotation') and "commerce_supplier_documents"."status" in ('draft', 'confirmed', 'withdrawn') and "commerce_supplier_documents"."recorded_side" in ('buyer', 'supplier') and ("commerce_supplier_documents"."kind" = 'quotation') = ("commerce_supplier_documents"."order_id" is null and "commerce_supplier_documents"."outside_po_id" is null) and ("commerce_supplier_documents"."order_id" is null or "commerce_supplier_documents"."outside_po_id" is null) and ("commerce_supplier_documents"."kind" = 'quotation' or "commerce_supplier_documents"."seller_org_id" is not null or "commerce_supplier_documents"."outside_po_id" is not null) and ("commerce_supplier_documents"."against_id" is null or "commerce_supplier_documents"."kind" = 'credit_note') and char_length("commerce_supplier_documents"."number") between 1 and 40 and char_length("commerce_supplier_documents"."number_key") between 1 and 40 and jsonb_typeof("commerce_supplier_documents"."lines") = 'array' and jsonb_array_length("commerce_supplier_documents"."lines") between 1 and 100 and "commerce_supplier_documents"."round_off_paise" between -100 and 100 and "commerce_supplier_documents"."total_paise" >= 0 and ("commerce_supplier_documents"."freight_paise" is null or "commerce_supplier_documents"."freight_paise" >= 0) and ("commerce_supplier_documents"."freight_gst_paise" is null or "commerce_supplier_documents"."freight_paise" is not null) and ("commerce_supplier_documents"."supplier_name" is null or char_length("commerce_supplier_documents"."supplier_name") <= 200) and ("commerce_supplier_documents"."valid_until" is null or "commerce_supplier_documents"."kind" = 'quotation') and ("commerce_supplier_documents"."extraction_id" is null) = ("commerce_supplier_documents"."ai_model" is null) and ("commerce_supplier_documents"."extraction_id" is null) = ("commerce_supplier_documents"."ai_prompt_version" is null) and ("commerce_supplier_documents"."status" = 'draft') = ("commerce_supplier_documents"."confirmed_at" is null and "commerce_supplier_documents"."withdrawn_at" is null) and ("commerce_supplier_documents"."confirmed_at" is null) = ("commerce_supplier_documents"."confirmed_by" is null) and ("commerce_supplier_documents"."withdrawn_at" is null) = ("commerce_supplier_documents"."withdrawn_by" is null) and ("commerce_supplier_documents"."status" = 'withdrawn') = ("commerce_supplier_documents"."withdrawn_at" is not null) and ("commerce_supplier_documents"."withdrawn_at" is null) = ("commerce_supplier_documents"."withdraw_reason" is null) and ("commerce_supplier_documents"."withdraw_reason" is null or char_length("commerce_supplier_documents"."withdraw_reason") between 3 and 500) and "commerce_supplier_documents"."version" >= 1);--> statement-breakpoint
-- O-R1: a receipt version is kept as written; a correction is a new row.
CREATE FUNCTION commerce_outside_receipts_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an outside receipt is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_outside_receipts_kept BEFORE UPDATE OR DELETE ON commerce_outside_receipts
  FOR EACH ROW EXECUTE FUNCTION commerce_outside_receipts_kept();
--> statement-breakpoint
-- O-I3: an override is written once.
CREATE FUNCTION commerce_outside_match_overrides_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'an outside match override is kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_outside_match_overrides_kept BEFORE UPDATE OR DELETE ON commerce_outside_match_overrides
  FOR EACH ROW EXECUTE FUNCTION commerce_outside_match_overrides_kept();
--> statement-breakpoint
-- O-M1: a payment is never edited or deleted; only a recorded one is voided, once.
CREATE FUNCTION commerce_outside_payments_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'voided_by', 'voided_at', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an outside payment is kept as written (DELETE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving)
     OR OLD.status <> 'recorded' OR NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'an outside payment is kept as written (UPDATE on %)', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_outside_payments_kept BEFORE UPDATE OR DELETE ON commerce_outside_payments
  FOR EACH ROW EXECUTE FUNCTION commerce_outside_payments_kept();
--> statement-breakpoint
-- O-M3 (an engineering reading, not legal advice; CA to confirm): the statutory values a payment's
-- TDS suggestion and cash warning read, shipped as dated rows (configuration.md C6).
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG23001', 'commerce.outside_purchases.tds_goods_threshold_paise', 'default', '500000000',
    '2021-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-23), CA to confirm: TDS on purchase of goods beyond ₹50,00,000 paid to one seller in a financial year, where the buyer''s turnover last year passed ₹10 crore (Income-tax Act 1961 s.194Q, from 01-07-2021).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG23002', 'commerce.outside_purchases.tds_goods_rate_bps', 'default', '10',
    '2021-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-23), CA to confirm: 0.1% (Income-tax Act 1961 s.194Q).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG23003', 'commerce.outside_purchases.tds_goods_no_pan_rate_bps', 'default', '500',
    '2021-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-23), CA to confirm: 5% where the seller gives no PAN (Income-tax Act 1961 s.206AA(1A)).',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG23004', 'commerce.outside_purchases.tds_goods_section', 'default', '"194Q"',
    '2021-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-23), CA to confirm: s.194Q of the 1961 Act; the 2025 Act''s provision to be named by the CA.',
    NULL, 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG23005', 'commerce.outside_purchases.cash_limit_paise', 'default', '1000000',
    '2017-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-23), CA to confirm: an expense paid in cash above ₹10,000 to a person in a day is disallowed (Income-tax Act 1961 s.40A(3), from 01-04-2017).',
    NULL, 'system', now(), 'system', now());
