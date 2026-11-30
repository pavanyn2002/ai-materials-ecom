-- TC-08 (PRODUCT_PLAN.md, Phase FC; owner, 2026-10-31): e-invoicing's reporting window, and each
-- business's written authority for the platform to issue its tax invoices on its behalf.
--
-- The authority (network_invoicing_authorities): who accepted which version of the text, when, its
-- SHA-256 and register row, and the request that carried it. Append-only: a trigger refuses any
-- change or deletion; a new version is a new row. Before Projects or Enquiries ask Payments for an
-- invoice in a vendor's name, Network refuses unless one authorises it
-- (network.invoicing_authority.*, commercial and dated, the lawyer's to confirm: their shipped
-- values are the registry's defaults, so no rows are seeded for them).
--
-- tax.einvoice.reporting_window_days: GSTN's advisory, from 1 April 2025 a taxpayer with aggregate
-- annual turnover of ₹10 crore or more cannot report an invoice to the IRP more than 30 days after
-- its date. Statutory, so seeded as a cited row (configuration.md C6). CA to confirm.
CREATE TABLE "network_invoicing_authorities" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"version" text NOT NULL,
	"text_sha256" text NOT NULL,
	"text_row_id" text,
	"accepted_by" text NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"method" text NOT NULL,
	"request_id" text,
	CONSTRAINT "network_invoicing_authorities_ck" CHECK ("network_invoicing_authorities"."method" in ('click_through') and "network_invoicing_authorities"."text_sha256" ~ '^[0-9a-f]{64}$' and char_length("network_invoicing_authorities"."version") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "network_invoicing_authorities" ADD CONSTRAINT "network_invoicing_authorities_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "network_invoicing_authorities_text_uq" ON "network_invoicing_authorities" USING btree ("org_id","version","text_sha256");--> statement-breakpoint
CREATE INDEX "network_invoicing_authorities_org_idx" ON "network_invoicing_authorities" USING btree ("org_id","accepted_at");--> statement-breakpoint
CREATE FUNCTION network_invoicing_authority_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'invoicing authorities are append-only' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER network_invoicing_authorities_append_only BEFORE UPDATE OR DELETE ON network_invoicing_authorities
  FOR EACH ROW EXECUTE FUNCTION network_invoicing_authority_append_only();
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000TC08001', 'tax.einvoice.reporting_window_days', 'default', '30',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-08), CA to confirm: GSTN advisory, an invoice is reported to the IRP within 30 days of its date by a taxpayer with aggregate annual turnover of ₹10 crore or more (from 1 April 2025); 0 for no limit below that.',
    'Applies with tax.einvoice.applicable_from; turnover is the PAN''s.', 'system', now(), 'system', now());
