CREATE TABLE "invoice_lines" (
	"invoice_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"original_line_no" integer,
	"description" text NOT NULL,
	"hsn_code" text NOT NULL,
	"quantity" text NOT NULL,
	"unit" text NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_rate_bps" integer NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"igst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	CONSTRAINT "invoice_lines_invoice_id_line_no_pk" PRIMARY KEY("invoice_id","line_no"),
	CONSTRAINT "invoice_lines_amounts_ck" CHECK (taxable_paise > 0 AND total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise)
);
--> statement-breakpoint
DROP INDEX "invoices_hold_kind_uq";--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "entry_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "issuer_address" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "original_invoice_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "request_key" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "request_hash" text;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_hold_kind_uq" ON "invoices" USING btree ("hold_id","kind") WHERE "invoices"."kind" <> 'credit_note';--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_request_key_unique" UNIQUE("request_key");--> statement-breakpoint
-- Lines are part of their invoice: immutable like it (invoices-and-tax.md I2).
CREATE TRIGGER invoice_lines_immutable BEFORE UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION ledger_immutable();
--> statement-breakpoint
-- Every release invoice has its entry; goods invoices and credit notes are issued outside a
-- release (materials-orders.md Q4, C7), and a credit note always names its invoice.
ALTER TABLE invoices ADD CONSTRAINT invoices_kind_ck CHECK (
  kind IN ('commission', 'platform_fee', 'service_9_5', 'supply', 'credit_note')
  AND (entry_id IS NOT NULL OR kind IN ('supply', 'credit_note'))
  AND ((kind = 'credit_note') = (original_invoice_id IS NOT NULL))
);