-- Hand-written (docs/design/inspection-fees.md §4, TF-13): {Brand}'s invoice for a service it
-- supplies to a customer in its own name (a paid inspection), issued when the inspection's hold is
-- earned, with the earn's journal entry. The hold purpose `inspection` needs no change here: the
-- purpose column has no check.
ALTER TABLE invoices DROP CONSTRAINT invoices_kind_ck;--> statement-breakpoint
ALTER TABLE invoices ADD CONSTRAINT invoices_kind_ck CHECK (
  kind IN ('commission', 'platform_fee', 'service_9_5', 'supply', 'credit_note', 'subscription', 'platform_service')
  AND (entry_id IS NOT NULL OR kind IN ('supply', 'credit_note'))
  AND ((kind = 'credit_note') = (original_invoice_id IS NOT NULL))
);
