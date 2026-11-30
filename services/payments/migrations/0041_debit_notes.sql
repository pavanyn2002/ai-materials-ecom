-- A supplier's debit note against its goods invoice (docs/design/gst-documents.md §3; CGST Act
-- s.34(3), r.53(1A); FG-05): kind `debit_note`, issued outside a release like a credit note, naming
-- its invoice, and several per hold. Chained on 0040; the lane rechains it at the batch. No personal
-- data is added. The kind check is hand-written, as 0012, 0027 and 0035 wrote it.
DROP INDEX "invoices_hold_kind_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_hold_kind_uq" ON "invoices" USING btree ("hold_id","kind") WHERE "invoices"."kind" not in ('credit_note', 'debit_note');--> statement-breakpoint
ALTER TABLE invoices DROP CONSTRAINT invoices_kind_ck;--> statement-breakpoint
ALTER TABLE invoices ADD CONSTRAINT invoices_kind_ck CHECK (
  kind IN ('commission', 'platform_fee', 'service_9_5', 'supply', 'credit_note', 'subscription', 'platform_service', 'debit_note')
  AND (entry_id IS NOT NULL OR kind IN ('supply', 'credit_note', 'debit_note'))
  AND ((kind IN ('credit_note', 'debit_note')) = (original_invoice_id IS NOT NULL))
);
