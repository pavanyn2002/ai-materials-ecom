-- Invoices are immutable (docs/design/invoices-and-tax.md I2): a correction is a credit note.
-- The PDF reference lives in invoice_documents, so nothing ever needs to update an invoice.
CREATE TRIGGER invoices_immutable BEFORE UPDATE OR DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();
--> statement-breakpoint
CREATE TRIGGER invoice_documents_immutable BEFORE UPDATE OR DELETE ON invoice_documents
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();
