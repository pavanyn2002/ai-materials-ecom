CREATE TABLE "toolkit_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"gstin" text,
	"legal_name" text,
	"billing_address" text,
	"state_code" text,
	"notes" text,
	"archived_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_clients_ck" CHECK (char_length("toolkit_clients"."name") between 1 and 120 and ("toolkit_clients"."gstin" is null) = ("toolkit_clients"."legal_name" is null) and ("toolkit_clients"."billing_address" is null or char_length("toolkit_clients"."billing_address") <= 400) and ("toolkit_clients"."notes" is null or char_length("toolkit_clients"."notes") <= 500) and ("toolkit_clients"."state_code" is null or "toolkit_clients"."state_code" ~ '^[A-Z]{2}$'))
);
--> statement-breakpoint
CREATE TABLE "toolkit_counters" (
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"next_number" integer NOT NULL,
	CONSTRAINT "toolkit_counters_org_id_kind_pk" PRIMARY KEY("org_id","kind")
);
--> statement-breakpoint
CREATE TABLE "toolkit_invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"client_id" text NOT NULL,
	"quote_id" text,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"lines" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"cgst_paise" bigint NOT NULL,
	"sgst_paise" bigint NOT NULL,
	"igst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"place_of_supply" text NOT NULL,
	"prefix" text NOT NULL,
	"due_on" date NOT NULL,
	"request_key" text,
	"supplier" jsonb NOT NULL,
	"buyer" jsonb NOT NULL,
	"payments_invoice_id" text,
	"number" text,
	"issued_at" timestamp with time zone,
	"pdf_media_id" text,
	"credit_note_id" text,
	"credit_note_number" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_invoices_ck" CHECK ("toolkit_invoices"."status" in ('issuing', 'issued', 'cancelled') and jsonb_typeof("toolkit_invoices"."lines") = 'array' and jsonb_array_length("toolkit_invoices"."lines") between 1 and 100 and "toolkit_invoices"."taxable_paise" > 0 and "toolkit_invoices"."total_paise" = "toolkit_invoices"."taxable_paise" + "toolkit_invoices"."cgst_paise" + "toolkit_invoices"."sgst_paise" + "toolkit_invoices"."igst_paise" and ("toolkit_invoices"."status" = 'issuing') = ("toolkit_invoices"."number" is null) and ("toolkit_invoices"."status" = 'cancelled') = ("toolkit_invoices"."cancelled_at" is not null) and "toolkit_invoices"."place_of_supply" ~ '^\d{2}$')
);
--> statement-breakpoint
CREATE TABLE "toolkit_links" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text NOT NULL,
	"payments_link_id" text,
	"short_url" text,
	"expires_at" timestamp with time zone,
	"failure_code" text,
	"hold_id" text,
	"paid_at" timestamp with time zone,
	"release_status" text NOT NULL,
	"released_at" timestamp with time zone,
	"release_error" text,
	"paid_hint_at" timestamp with time zone,
	"release_breakdown" jsonb,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_links_ck" CHECK ("toolkit_links"."amount_paise" > 0 and "toolkit_links"."status" in ('creating', 'open', 'failed', 'paid') and "toolkit_links"."release_status" in ('none', 'due', 'released', 'refund_due', 'refunded') and ("toolkit_links"."status" = 'paid') = ("toolkit_links"."hold_id" is not null) and ("toolkit_links"."release_status" = 'none') = ("toolkit_links"."status" <> 'paid'))
);
--> statement-breakpoint
CREATE TABLE "toolkit_quotes" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"client_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"lines" jsonb NOT NULL,
	"taxable_paise" bigint NOT NULL,
	"gst_paise" bigint NOT NULL,
	"total_paise" bigint NOT NULL,
	"gst_registered" boolean NOT NULL,
	"notes" text,
	"valid_until" date NOT NULL,
	"status" text NOT NULL,
	"share_token_hash" text,
	"sent_at" timestamp with time zone,
	"first_opened_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"accepted_name" text,
	"accepted_ip" text,
	"declined_at" timestamp with time zone,
	"decline_reason" text,
	"pdf_media_id" text,
	"template_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_quotes_ck" CHECK ("toolkit_quotes"."status" in ('draft', 'sent', 'accepted', 'declined') and jsonb_typeof("toolkit_quotes"."lines") = 'array' and jsonb_array_length("toolkit_quotes"."lines") between 1 and 100 and "toolkit_quotes"."taxable_paise" >= 0 and "toolkit_quotes"."gst_paise" >= 0 and "toolkit_quotes"."total_paise" = "toolkit_quotes"."taxable_paise" + "toolkit_quotes"."gst_paise" and char_length("toolkit_quotes"."title") between 1 and 120 and ("toolkit_quotes"."status" = 'draft') = ("toolkit_quotes"."sent_at" is null) and ("toolkit_quotes"."status" = 'accepted') = ("toolkit_quotes"."accepted_at" is not null) and ("toolkit_quotes"."status" = 'declined') = ("toolkit_quotes"."declined_at" is not null) and ("toolkit_quotes"."status" <> 'draft' or "toolkit_quotes"."share_token_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "toolkit_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"method" text NOT NULL,
	"link_id" text,
	"reference" text,
	"received_on" date NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_receipts_ck" CHECK ("toolkit_receipts"."amount_paise" > 0 and "toolkit_receipts"."method" in ('link', 'cash', 'bank', 'upi', 'cheque', 'other') and ("toolkit_receipts"."method" = 'link') = ("toolkit_receipts"."link_id" is not null) and ("toolkit_receipts"."reference" is null or char_length("toolkit_receipts"."reference") <= 64))
);
--> statement-breakpoint
CREATE TABLE "toolkit_settings" (
	"org_id" text PRIMARY KEY NOT NULL,
	"business_name" text,
	"invoice_prefix" text NOT NULL,
	"payment_terms_days" integer NOT NULL,
	"quote_validity_days" integer NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "toolkit_settings_ck" CHECK ("toolkit_settings"."invoice_prefix" ~ '^[A-Z][A-Z0-9]{0,2}$' and "toolkit_settings"."payment_terms_days" between 0 and 90 and "toolkit_settings"."quote_validity_days" between 1 and 90 and ("toolkit_settings"."business_name" is null or char_length("toolkit_settings"."business_name") between 1 and 120))
);
--> statement-breakpoint
ALTER TABLE "toolkit_invoices" ADD CONSTRAINT "toolkit_invoices_client_id_toolkit_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "toolkit_clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolkit_invoices" ADD CONSTRAINT "toolkit_invoices_quote_id_toolkit_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "toolkit_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolkit_links" ADD CONSTRAINT "toolkit_links_invoice_id_toolkit_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "toolkit_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolkit_quotes" ADD CONSTRAINT "toolkit_quotes_client_id_toolkit_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "toolkit_clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolkit_receipts" ADD CONSTRAINT "toolkit_receipts_invoice_id_toolkit_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "toolkit_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "toolkit_clients_org_idx" ON "toolkit_clients" USING btree ("org_id","archived_at","name");--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_invoices_quote_uq" ON "toolkit_invoices" USING btree ("quote_id") WHERE "toolkit_invoices"."quote_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_invoices_key_uq" ON "toolkit_invoices" USING btree ("org_id","request_key") WHERE "toolkit_invoices"."request_key" is not null;--> statement-breakpoint
CREATE INDEX "toolkit_invoices_org_idx" ON "toolkit_invoices" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "toolkit_invoices_client_idx" ON "toolkit_invoices" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_links_hold_uq" ON "toolkit_links" USING btree ("hold_id");--> statement-breakpoint
CREATE INDEX "toolkit_links_invoice_idx" ON "toolkit_links" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "toolkit_links_release_idx" ON "toolkit_links" USING btree ("release_status");--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_quotes_number_uq" ON "toolkit_quotes" USING btree ("org_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_quotes_token_uq" ON "toolkit_quotes" USING btree ("share_token_hash");--> statement-breakpoint
CREATE INDEX "toolkit_quotes_org_idx" ON "toolkit_quotes" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "toolkit_quotes_client_idx" ON "toolkit_quotes" USING btree ("client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "toolkit_receipts_link_uq" ON "toolkit_receipts" USING btree ("link_id") WHERE "toolkit_receipts"."link_id" is not null;--> statement-breakpoint
CREATE INDEX "toolkit_receipts_invoice_idx" ON "toolkit_receipts" USING btree ("invoice_id");--> statement-breakpoint
-- A toolkit invoice's client, lines and figures are kept as issued (toolkit.md K4): only its
-- issue, PDF and cancellation are recorded on it; nothing is deleted.
CREATE FUNCTION toolkit_invoices_kept() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moving text[] := ARRAY['status', 'payments_invoice_id', 'number', 'issued_at', 'pdf_media_id', 'credit_note_id', 'credit_note_number', 'cancelled_at', 'cancel_reason', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - moving) IS DISTINCT FROM (to_jsonb(OLD) - moving) THEN
    RAISE EXCEPTION 'toolkit invoices are kept as issued (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER toolkit_invoices_kept BEFORE UPDATE OR DELETE ON toolkit_invoices
  FOR EACH ROW EXECUTE FUNCTION toolkit_invoices_kept();
--> statement-breakpoint
-- A receipt is kept as recorded (toolkit.md Q7).
CREATE FUNCTION toolkit_receipts_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'toolkit receipts are kept as recorded (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER toolkit_receipts_kept BEFORE UPDATE OR DELETE ON toolkit_receipts
  FOR EACH ROW EXECUTE FUNCTION toolkit_receipts_kept();
