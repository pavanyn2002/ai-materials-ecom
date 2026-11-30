-- Document templates (docs/design/adaptability.md §6.4, A3, R3-30): templates are items of the
-- definition register (`config_items`, kind `document_template`, R3-13's 0131), so they need no
-- table of their own. A sent toolkit quote keeps the template its PDF was printed with, as the
-- register names it ({kind, key, itemId, revision}); null for the shipped template, a draft, and
-- every quote sent before.
ALTER TABLE "toolkit_quotes" ADD COLUMN "pdf_template_ref" jsonb;--> statement-breakpoint
ALTER TABLE "toolkit_quotes" ADD CONSTRAINT "toolkit_quotes_pdf_template_ref_ck" CHECK ("toolkit_quotes"."pdf_template_ref" is null or (jsonb_typeof("toolkit_quotes"."pdf_template_ref") = 'object' and "toolkit_quotes"."pdf_template_ref" ->> 'itemId' is not null and "toolkit_quotes"."pdf_template_ref" ->> 'revision' is not null));
