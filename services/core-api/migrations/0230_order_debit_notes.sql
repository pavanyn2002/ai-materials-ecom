-- A price increase on an invoiced seller order (docs/design/gst-documents.md §3; FG-05): the
-- seller's proposal, the buyer's top-up of the order's hold that pays it, and the debit note Payments
-- issued. Chained on 0225; the lane rechains it at the batch. Personal data: none beyond the ids of
-- who proposed and decided (as every order row keeps). Also seeds the statutory GSTR-1 B2CL threshold.
CREATE TABLE "commerce_order_debit_notes" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"seller_org_id" text NOT NULL,
	"original_invoice_id" text NOT NULL,
	"lines" jsonb NOT NULL,
	"reason" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"intent_id" text,
	"intent_expires_at" timestamp with time zone,
	"attempt" integer NOT NULL,
	"invoice_id" text,
	"number" text,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"swept_at" timestamp with time zone,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commerce_order_debit_notes_ck" CHECK ("commerce_order_debit_notes"."status" in ('proposed', 'accepted', 'paid', 'issued', 'declined', 'withdrawn', 'lapsed')
        and "commerce_order_debit_notes"."amount_paise" > 0 and jsonb_typeof("commerce_order_debit_notes"."lines") = 'array'
        and char_length("commerce_order_debit_notes"."reason") between 3 and 200 and "commerce_order_debit_notes"."attempt" >= 0 and "commerce_order_debit_notes"."version" >= 1
        and ("commerce_order_debit_notes"."status" = 'issued') = ("commerce_order_debit_notes"."invoice_id" is not null)
        and ("commerce_order_debit_notes"."invoice_id" is null) = ("commerce_order_debit_notes"."number" is null)
        and ("commerce_order_debit_notes"."status" not in ('paid', 'issued') or "commerce_order_debit_notes"."paid_at" is not null)
        and ("commerce_order_debit_notes"."status" <> 'accepted' or "commerce_order_debit_notes"."intent_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "commerce_order_debit_notes" ADD CONSTRAINT "commerce_order_debit_notes_order_id_materials_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "materials_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_debit_notes_open_uq" ON "commerce_order_debit_notes" USING btree ("order_id") WHERE "commerce_order_debit_notes"."status" in ('proposed', 'accepted', 'paid');--> statement-breakpoint
CREATE INDEX "commerce_order_debit_notes_order_idx" ON "commerce_order_debit_notes" USING btree ("order_id","proposed_at");--> statement-breakpoint
CREATE INDEX "commerce_order_debit_notes_due_idx" ON "commerce_order_debit_notes" USING btree ("status","swept_at") WHERE "commerce_order_debit_notes"."status" in ('proposed', 'accepted', 'paid');--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_debit_notes_invoice_uq" ON "commerce_order_debit_notes" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_order_debit_notes_intent_uq" ON "commerce_order_debit_notes" USING btree ("intent_id");--> statement-breakpoint
-- tax.gstr1.b2cl_threshold_paise (FG-05, gst-documents.md §5): statutory, so seeded as cited rows
-- (configuration.md C6): ₹2,50,000 from the start of GST, ₹1,00,000 from 1 August 2024. CA to confirm.
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG05001', 'tax.gstr1.b2cl_threshold_paise', 'default', '25000000',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-05), CA to confirm: GSTR-1 Table 5 (B2CL) took an inter-state invoice to an unregistered person above ₹2,50,000 (CGST Rule 59 format) until 31 July 2024.',
    'Read by Payments'' GSTR-1 input at the month''s last day.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG05002', 'tax.gstr1.b2cl_threshold_paise', 'default', '10000000',
    '2024-08-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-05), CA to confirm: GSTR-1 Table 5 (B2CL) takes an inter-state invoice to an unregistered person above ₹1,00,000 (Notification 12/2024-Central Tax, from 1 August 2024).',
    'Read by Payments'' GSTR-1 input at the month''s last day.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG05003', 'tax.einvoice.document_kinds', 'default',
    '["commission", "platform_fee", "service_9_5", "subscription", "credit_note", "debit_note"]',
    '2020-10-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-05), CA to confirm: debit notes are e-invoiced as DBN on the same terms as invoices and credit notes from e-invoicing''s start (CGST Rules r.48(4), Notification 13/2020-CT, from 1 October 2020).',
    'Adds debit_note to R3-18''s row (gst-documents.md §4).', 'system', now(), 'system', now());
