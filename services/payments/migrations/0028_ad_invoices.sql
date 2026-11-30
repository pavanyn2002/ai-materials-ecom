CREATE TABLE "ad_invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"statement_ref" text NOT NULL,
	"payee_ref" text NOT NULL,
	"month" text NOT NULL,
	"clicks" integer NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"invoice_id" text NOT NULL,
	"entry_id" text NOT NULL,
	"recovered_paise" bigint DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ad_invoices_statement_ref_unique" UNIQUE("statement_ref"),
	CONSTRAINT "ad_invoices_ck" CHECK ("ad_invoices"."taxable_paise" > 0 and "ad_invoices"."gst_paise" >= 0
        and "ad_invoices"."total_paise" = "ad_invoices"."taxable_paise" + "ad_invoices"."gst_paise"
        and "ad_invoices"."recovered_paise" >= 0 and "ad_invoices"."recovered_paise" <= "ad_invoices"."total_paise"
        and "ad_invoices"."status" in ('open', 'recovered')
        and ("ad_invoices"."status" = 'recovered') = ("ad_invoices"."recovered_paise" = "ad_invoices"."total_paise"))
);
--> statement-breakpoint
CREATE TABLE "ad_recoveries" (
	"id" text PRIMARY KEY NOT NULL,
	"ad_invoice_id" text NOT NULL,
	"hold_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"entry_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ad_recoveries_amount_ck" CHECK ("ad_recoveries"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE INDEX "ad_invoices_payee_idx" ON "ad_invoices" USING btree ("payee_ref","status","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "ad_recoveries_invoice_hold_uq" ON "ad_recoveries" USING btree ("ad_invoice_id","hold_id");
--> statement-breakpoint
CREATE INDEX "ad_recoveries_hold_idx" ON "ad_recoveries" USING btree ("hold_id");
