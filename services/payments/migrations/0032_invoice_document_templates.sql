-- Document templates (docs/design/adaptability.md §6.4, A3, R3-30): an invoice's PDF keeps the
-- template it was printed with, as core-api's definition register names it ({kind, key, itemId,
-- revision}); null is the shipped template, as on every PDF made before. The row stays immutable
-- (0008's guard): the ref is written with the PDF, once.
ALTER TABLE "invoice_documents" ADD COLUMN "template_ref" jsonb;--> statement-breakpoint
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_template_ref_ck" CHECK ("invoice_documents"."template_ref" is null or (jsonb_typeof("invoice_documents"."template_ref") = 'object' and "invoice_documents"."template_ref" ->> 'itemId' is not null and "invoice_documents"."template_ref" ->> 'revision' is not null));
