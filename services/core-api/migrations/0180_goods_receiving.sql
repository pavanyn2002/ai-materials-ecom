-- Goods receiving (docs/design/goods-receiving.md; plan TD-10). Written by hand, as
-- drizzle-kit would write it.
--
-- commerce_order_dispatches: a part of a seller order that left its seller, with the lines and
-- quantities it carried, and the one closure of what the seller will not send.
-- commerce_goods_receipts: the buying side's receipt of a part (or of an order that left whole)
-- by line: counted, accepted, damaged, rejected, held, short, measured; a correction is a new
-- version naming the one it replaces. Kept as written (a trigger).
-- commerce_receipt_inspections: a held quantity accepted or rejected by an inspector. Kept as
-- written (a trigger).
-- commerce_order_receiving: whether receiving keeps the order's hold disputed at Payments.
-- commerce_spec_approvals: a business's sample/specification approval of a variant before the
-- bulk goes out.
-- commerce_order_exceptions: two more kinds, `shortage` and `quality_hold` (its check rewritten).
--
-- Settings commerce.receiving.* and commerce.spec_approvals.* are code defaults
-- (receiving-settings.ts); the permission org:purchases:receive is Identity's (roles.ts).
CREATE TABLE "commerce_goods_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"dispatch_id" text,
	"root_id" text NOT NULL,
	"version" integer NOT NULL,
	"supersedes_id" text,
	"buyer_org_id" text,
	"seller_org_id" text NOT NULL,
	"recorded_by" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"lines" jsonb NOT NULL,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"correction_reason" text,
	"request_key" text,
	"request_hash" text,
	CONSTRAINT "commerce_goods_receipts_ck" CHECK ("commerce_goods_receipts"."version" >= 1 and ("commerce_goods_receipts"."version" = 1) = ("commerce_goods_receipts"."supersedes_id" is null) and ("commerce_goods_receipts"."version" = 1) = ("commerce_goods_receipts"."correction_reason" is null) and ("commerce_goods_receipts"."version" > 1 or "commerce_goods_receipts"."root_id" = "commerce_goods_receipts"."id") and ("commerce_goods_receipts"."correction_reason" is null or char_length("commerce_goods_receipts"."correction_reason") between 3 and 500) and jsonb_typeof("commerce_goods_receipts"."lines") = 'array' and jsonb_array_length("commerce_goods_receipts"."lines") between 1 and 200 and cardinality("commerce_goods_receipts"."photo_ids") <= 20 and ("commerce_goods_receipts"."request_key" is null) = ("commerce_goods_receipts"."request_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "commerce_order_dispatches" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"lines" jsonb NOT NULL,
	"vehicle_number" text,
	"eway_bill_number" text,
	"reason" text,
	"request_key" text,
	"request_hash" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"delivered_by" text,
	"proof_photo_ids" text[] DEFAULT '{}' NOT NULL,
	"received_by" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_dispatches_ck" CHECK ("commerce_order_dispatches"."kind" in ('shipment', 'closure') and "commerce_order_dispatches"."seq" between 1 and 100 and jsonb_typeof("commerce_order_dispatches"."lines") = 'array' and jsonb_array_length("commerce_order_dispatches"."lines") between 1 and 200 and ("commerce_order_dispatches"."kind" = 'closure') = ("commerce_order_dispatches"."reason" is not null) and ("commerce_order_dispatches"."reason" is null or char_length("commerce_order_dispatches"."reason") between 3 and 500) and ("commerce_order_dispatches"."kind" = 'shipment' or ("commerce_order_dispatches"."delivered_at" is null and "commerce_order_dispatches"."vehicle_number" is null and "commerce_order_dispatches"."eway_bill_number" is null)) and ("commerce_order_dispatches"."delivered_at" is null) = ("commerce_order_dispatches"."delivered_by" is null) and ("commerce_order_dispatches"."received_by" is null or char_length("commerce_order_dispatches"."received_by") <= 120) and cardinality("commerce_order_dispatches"."proof_photo_ids") <= 20 and ("commerce_order_dispatches"."request_key" is null) = ("commerce_order_dispatches"."request_hash" is null) and "commerce_order_dispatches"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "commerce_order_receiving" (
	"order_id" text PRIMARY KEY NOT NULL,
	"dispute_open" boolean NOT NULL,
	"disputed_at" timestamp with time zone,
	"cleared_at" timestamp with time zone,
	"released_before" boolean DEFAULT false NOT NULL,
	"tried_at" timestamp with time zone,
	"pending_token" text,
	"pending_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_receiving_ck" CHECK ((not "commerce_order_receiving"."dispute_open" or "commerce_order_receiving"."disputed_at" is not null) and ("commerce_order_receiving"."pending_token" is null) = ("commerce_order_receiving"."pending_at" is null))
);
--> statement-breakpoint
CREATE TABLE "commerce_receipt_inspections" (
	"id" text PRIMARY KEY NOT NULL,
	"receipt_root_id" text NOT NULL,
	"order_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"decision" text NOT NULL,
	"quantity" integer NOT NULL,
	"note" text NOT NULL,
	"certificate_checked" boolean DEFAULT false NOT NULL,
	"photo_ids" text[] DEFAULT '{}' NOT NULL,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"request_key" text,
	"request_hash" text,
	CONSTRAINT "commerce_receipt_inspections_ck" CHECK ("commerce_receipt_inspections"."decision" in ('accept', 'reject') and "commerce_receipt_inspections"."line_no" >= 1 and "commerce_receipt_inspections"."quantity" between 1 and 10000000 and char_length("commerce_receipt_inspections"."note") between 3 and 500 and cardinality("commerce_receipt_inspections"."photo_ids") <= 20 and ("commerce_receipt_inspections"."request_key" is null) = ("commerce_receipt_inspections"."request_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "commerce_spec_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"buyer_org_id" text NOT NULL,
	"procurement_context_id" text,
	"variant_id" text NOT NULL,
	"boq_import_id" text,
	"boq_row_no" integer,
	"spec_revision" text NOT NULL,
	"specification" text NOT NULL,
	"batch" text,
	"sample_order_id" text,
	"attachment_ids" text[] DEFAULT '{}' NOT NULL,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_spec_approvals_ck" CHECK ("commerce_spec_approvals"."status" in ('pending', 'approved', 'rejected', 'revision_required', 'withdrawn') and ("commerce_spec_approvals"."boq_import_id" is null) = ("commerce_spec_approvals"."boq_row_no" is null) and ("commerce_spec_approvals"."boq_row_no" is null or "commerce_spec_approvals"."boq_row_no" >= 1) and char_length("commerce_spec_approvals"."spec_revision") between 1 and 40 and char_length("commerce_spec_approvals"."specification") between 3 and 1000 and ("commerce_spec_approvals"."batch" is null or char_length("commerce_spec_approvals"."batch") between 1 and 60) and cardinality("commerce_spec_approvals"."attachment_ids") <= 10 and ("commerce_spec_approvals"."status" in ('approved', 'rejected', 'revision_required')) = ("commerce_spec_approvals"."decided_at" is not null) and ("commerce_spec_approvals"."decided_at" is null) = ("commerce_spec_approvals"."decided_by" is null) and ("commerce_spec_approvals"."decision_note" is null or char_length("commerce_spec_approvals"."decision_note") between 3 and 500) and "commerce_spec_approvals"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" DROP CONSTRAINT "commerce_order_exceptions_ck";--> statement-breakpoint
ALTER TABLE "commerce_order_exceptions" ADD CONSTRAINT "commerce_order_exceptions_ck" CHECK ("commerce_order_exceptions"."kind" in ('acceptance_due', 'late', 'delivery_failed', 'proof_pending', 'pickup_unconfirmed', 'returned_to_seller', 'damage', 'return_stuck', 'supplier_delay', 'supplier_cancelled', 'recipient_unavailable', 'shortage', 'quality_hold') and "commerce_order_exceptions"."source" in ('derived', 'reported') and "commerce_order_exceptions"."status" in ('open', 'resolved') and "commerce_order_exceptions"."occurrence" >= 1 and "commerce_order_exceptions"."escalation_level" between 0 and 2 and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalated_at" is null) and ("commerce_order_exceptions"."escalation_level" = 0) = ("commerce_order_exceptions"."escalation_reason" is null) and ("commerce_order_exceptions"."owner_id" is null) = ("commerce_order_exceptions"."assigned_at" is null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolved_at" is not null) and ("commerce_order_exceptions"."status" = 'resolved') = ("commerce_order_exceptions"."resolution" is not null) and ("commerce_order_exceptions"."evidence" is null or char_length("commerce_order_exceptions"."evidence") between 1 and 1000) and ("commerce_order_exceptions"."note" is null or char_length("commerce_order_exceptions"."note") <= 500) and ("commerce_order_exceptions"."next_step_note" is null or char_length("commerce_order_exceptions"."next_step_note") between 1 and 500) and "commerce_order_exceptions"."resolve_by" >= "commerce_order_exceptions"."respond_by" and "commerce_order_exceptions"."version" >= 1);--> statement-breakpoint
ALTER TABLE "commerce_goods_receipts" ADD CONSTRAINT "commerce_goods_receipts_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_goods_receipts" ADD CONSTRAINT "commerce_goods_receipts_dispatch_id_commerce_order_dispatches_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "commerce_order_dispatches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_goods_receipts" ADD CONSTRAINT "commerce_goods_receipts_supersedes_fk" FOREIGN KEY ("supersedes_id") REFERENCES "commerce_goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_dispatches" ADD CONSTRAINT "commerce_order_dispatches_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_receiving" ADD CONSTRAINT "commerce_order_receiving_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_receipt_inspections" ADD CONSTRAINT "commerce_receipt_inspections_receipt_root_id_commerce_goods_receipts_id_fk" FOREIGN KEY ("receipt_root_id") REFERENCES "commerce_goods_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_receipt_inspections" ADD CONSTRAINT "commerce_receipt_inspections_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_spec_approvals" ADD CONSTRAINT "commerce_spec_approvals_context_fk" FOREIGN KEY ("procurement_context_id") REFERENCES "commerce_procurement_contexts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_spec_approvals" ADD CONSTRAINT "commerce_spec_approvals_sample_fk" FOREIGN KEY ("sample_order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_goods_receipts_supersedes_uq" ON "commerce_goods_receipts" USING btree ("supersedes_id") WHERE "commerce_goods_receipts"."supersedes_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_goods_receipts_part_uq" ON "commerce_goods_receipts" USING btree ("dispatch_id") WHERE "commerce_goods_receipts"."dispatch_id" is not null and "commerce_goods_receipts"."version" = 1;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_goods_receipts_whole_uq" ON "commerce_goods_receipts" USING btree ("order_id") WHERE "commerce_goods_receipts"."dispatch_id" is null and "commerce_goods_receipts"."version" = 1;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_goods_receipts_key_uq" ON "commerce_goods_receipts" USING btree ("order_id","request_key") WHERE "commerce_goods_receipts"."request_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_goods_receipts_version_uq" ON "commerce_goods_receipts" USING btree ("root_id","version");--> statement-breakpoint
CREATE INDEX "commerce_goods_receipts_order_idx" ON "commerce_goods_receipts" USING btree ("order_id","recorded_at");--> statement-breakpoint
CREATE INDEX "commerce_goods_receipts_buyer_idx" ON "commerce_goods_receipts" USING btree ("buyer_org_id","recorded_at") WHERE "commerce_goods_receipts"."buyer_org_id" is not null;--> statement-breakpoint
CREATE INDEX "commerce_goods_receipts_seller_idx" ON "commerce_goods_receipts" USING btree ("seller_org_id","recorded_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_dispatches_seq_uq" ON "commerce_order_dispatches" USING btree ("order_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_dispatches_key_uq" ON "commerce_order_dispatches" USING btree ("order_id","request_key") WHERE "commerce_order_dispatches"."request_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_dispatches_closure_uq" ON "commerce_order_dispatches" USING btree ("order_id") WHERE "commerce_order_dispatches"."kind" = 'closure';--> statement-breakpoint
CREATE INDEX "commerce_order_dispatches_seller_idx" ON "commerce_order_dispatches" USING btree ("seller_org_id","created_at");--> statement-breakpoint
CREATE INDEX "commerce_order_receiving_open_idx" ON "commerce_order_receiving" USING btree ("updated_at") WHERE "commerce_order_receiving"."dispute_open";--> statement-breakpoint
CREATE INDEX "commerce_receipt_inspections_receipt_idx" ON "commerce_receipt_inspections" USING btree ("receipt_root_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_receipt_inspections_key_uq" ON "commerce_receipt_inspections" USING btree ("order_id","request_key") WHERE "commerce_receipt_inspections"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "commerce_receipt_inspections_order_idx" ON "commerce_receipt_inspections" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_spec_approvals_org_idx" ON "commerce_spec_approvals" USING btree ("buyer_org_id","variant_id","requested_at");--> statement-breakpoint
CREATE INDEX "commerce_spec_approvals_boq_idx" ON "commerce_spec_approvals" USING btree ("boq_import_id","boq_row_no") WHERE "commerce_spec_approvals"."boq_import_id" is not null;--> statement-breakpoint
-- Receipts and inspections are kept as written (0179's pattern).
CREATE FUNCTION commerce_receiving_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'goods receipts and inspections are kept as written (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER commerce_goods_receipts_kept BEFORE UPDATE OR DELETE ON commerce_goods_receipts
  FOR EACH ROW EXECUTE FUNCTION commerce_receiving_kept();
--> statement-breakpoint
CREATE TRIGGER commerce_receipt_inspections_kept BEFORE UPDATE OR DELETE ON commerce_receipt_inspections
  FOR EACH ROW EXECUTE FUNCTION commerce_receiving_kept();
