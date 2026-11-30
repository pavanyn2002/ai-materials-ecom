-- Levies besides GST on invoices (docs/design/adaptability.md §4.2, R3-16): a cess or another
-- levy core-api's Pricing charged on a supply, by code, with the label and return column it had
-- then, on the invoice (by code) and on each goods line (with its computation, rate and base).
-- Every invoice issued before is `[]` and 0, so its sums and its total are unchanged: the sum
-- CHECKs become taxable + CGST + SGST + IGST + levy, and a levy's amount is the sum of its list.
-- One function sums a list, so the database holds `levy_paise` to its `levies` (I2). The checks
-- are added NOT VALID: every existing row is `[]` and 0, so none can fail them, and no row is read
-- (one `levy_sum` call each) under the exclusive lock while invoices are issued. New and updated
-- rows are checked at once; a later release may VALIDATE them (a lock that lets writes go on).
CREATE FUNCTION levy_sum(p_levies jsonb) RETURNS bigint
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
SELECT CASE WHEN jsonb_typeof(p_levies) = 'array'
  THEN (SELECT coalesce(sum((l.value->>'amountPaise')::bigint), 0)
    FROM jsonb_array_elements(p_levies) AS l(value))::bigint
  ELSE -1 END
$$;
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "levies" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "levy_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "levies" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD COLUMN "levy_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_amounts_ck";--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amounts_ck" CHECK (taxable_paise > 0 AND levy_paise >= 0 AND total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + levy_paise) NOT VALID;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_levies_ck" CHECK (levy_paise = levy_sum(levies)) NOT VALID;--> statement-breakpoint
ALTER TABLE "invoice_lines" DROP CONSTRAINT "invoice_lines_amounts_ck";--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_amounts_ck" CHECK (taxable_paise > 0 AND levy_paise >= 0 AND total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise + levy_paise) NOT VALID;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_levies_ck" CHECK (levy_paise = levy_sum(levies)) NOT VALID;
