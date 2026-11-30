-- E-invoicing (docs/design/adaptability.md §4.4, R3-18): {Brand}'s own B2B invoices are registered
-- at the IRP before they reach their recipient. An invoice that needs an IRN is issued `pending`;
-- the IRP's answer is kept on it (`registered` with the IRN, acknowledgement and signed QR code,
-- or `failed` for Finance's queue), and a cancellation within 24 hours makes it `cancelled`. Every
-- invoice issued before is null in each column: no IRN was required of it. The CHECK is added NOT
-- VALID (no existing row can fail it, and none is read under the exclusive lock); the guard lets
-- the IRP's answer in, once, and nothing else changes (I2). Requests to the IRP are their own rows,
-- with the recipient's name and address as Network gave them where the invoice holds none.
ALTER TABLE "invoices" ADD COLUMN "einvoice_status" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn_ack_no" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn_ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "signed_qr" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "irn_cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_einvoice_ck" CHECK ((einvoice_status IS NULL OR einvoice_status IN ('pending', 'failed')) AND irn IS NULL AND irn_ack_no IS NULL AND irn_ack_at IS NULL AND signed_qr IS NULL AND irn_cancelled_at IS NULL OR einvoice_status IS NOT NULL AND einvoice_status IN ('registered', 'cancelled') AND irn IS NOT NULL AND irn_ack_no IS NOT NULL AND irn_ack_at IS NOT NULL AND signed_qr IS NOT NULL AND (irn_cancelled_at IS NULL) = (einvoice_status = 'registered')) NOT VALID;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_irn_uq" ON "invoices" USING btree ("irn");--> statement-breakpoint
CREATE INDEX "invoices_einvoice_idx" ON "invoices" USING btree ("einvoice_status","issued_at") WHERE "invoices"."einvoice_status" in ('pending', 'failed');--> statement-breakpoint
CREATE TABLE "einvoice_requests" (
	"invoice_id" text PRIMARY KEY NOT NULL,
	"provider" text,
	"schema_version" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"error_code" text,
	"error_message" text,
	"buyer_name" text,
	"buyer_address" text,
	"signed_invoice" text,
	"cancel_reason" text,
	"cancel_remark" text,
	"cancelled_by" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "einvoice_requests_ck" CHECK (attempts >= 0)
);
--> statement-breakpoint
ALTER TABLE "einvoice_requests" ADD CONSTRAINT "einvoice_requests_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "einvoice_requests_due_idx" ON "einvoice_requests" USING btree ("next_attempt_at");--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  irp_columns text[] := ARRAY['einvoice_status', 'irn', 'irn_ack_no', 'irn_ack_at', 'signed_qr', 'irn_cancelled_at'];
BEGIN
  -- 0023: a person's name and address erased from their invoices, nothing else.
  IF TG_OP = 'UPDATE'
    AND OLD.recipient_name IS NOT NULL
    AND NEW.recipient_name = 'Erased customer'
    AND NEW.recipient_address IS NULL
    AND to_jsonb(NEW) - 'recipient_name' - 'recipient_address'
      = to_jsonb(OLD) - 'recipient_name' - 'recipient_address'
  THEN
    RETURN NEW;
  END IF;
  -- R3-18: the IRP's answer, nothing else. Pending and failed move to each other or to registered
  -- (the CHECK holds the IRN, acknowledgement and QR to be set then, and unset before); registered
  -- becomes cancelled keeping them. A cancelled IRN, or a set one, never changes again.
  IF TG_OP = 'UPDATE'
    AND to_jsonb(NEW) - irp_columns = to_jsonb(OLD) - irp_columns
    AND (
      (OLD.einvoice_status IN ('pending', 'failed')
        AND NEW.einvoice_status IN ('pending', 'failed', 'registered'))
      OR (OLD.einvoice_status = 'registered' AND NEW.einvoice_status = 'cancelled'
        AND NEW.irn = OLD.irn AND NEW.irn_ack_no = OLD.irn_ack_no
        AND NEW.irn_ack_at = OLD.irn_ack_at AND NEW.signed_qr = OLD.signed_qr)
    )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ledger rows are immutable (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END
$$;
