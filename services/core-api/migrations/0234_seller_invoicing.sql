-- FG-06 (docs/design/seller-invoicing.md; chained on FG-05's 0230, the lane rechains it at the
-- batch): sellers' written authority for invoices issued in their name, and suppliers' IRNs.
--
-- network_invoicing_authority_revocations: an owner's withdrawal of its authority, one per round;
-- each acceptance now records its round (the withdrawals before it, 0 for every earlier row), and
-- only the current round's acceptances authorise. network_einvoicing_declarations: a supplier's
-- declared aggregate turnover band, the latest in force. Both append-only, as the acceptances are.
-- Personal data: none beyond the ids of who acted and an optional reason the owner writes.
--
-- tax.einvoice.supplier_threshold_paise: CGST Rules r.48(4), statutory, so seeded as cited rows by
-- date (configuration.md C6): ₹500 crore from 1 October 2020 (Notification 13/2020-CT), ₹100 crore
-- from 1 January 2021 (88/2020-CT), ₹50 crore from 1 April 2021 (5/2021-CT), ₹20 crore from 1 April
-- 2022 (1/2022-CT), ₹10 crore from 1 October 2022 (17/2022-CT), ₹5 crore from 1 August 2023
-- (10/2023-CT). CA to confirm.
CREATE TABLE "network_einvoicing_declarations" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"turnover_band" text NOT NULL,
	"declared_by" text NOT NULL,
	"declared_at" timestamp with time zone NOT NULL,
	"request_id" text,
	CONSTRAINT "network_einvoicing_declarations_ck" CHECK ("network_einvoicing_declarations"."turnover_band" in ('upto_5cr', '5cr_to_10cr', '10cr_to_20cr', '20cr_to_50cr', '50cr_to_100cr', '100cr_to_500cr', 'above_500cr'))
);
--> statement-breakpoint
CREATE TABLE "network_invoicing_authority_revocations" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"round" integer NOT NULL,
	"reason" text,
	"revoked_by" text NOT NULL,
	"revoked_at" timestamp with time zone NOT NULL,
	"request_id" text,
	CONSTRAINT "network_invoicing_authority_revocations_ck" CHECK ("network_invoicing_authority_revocations"."round" >= 0 and ("network_invoicing_authority_revocations"."reason" is null or char_length("network_invoicing_authority_revocations"."reason") between 1 and 500))
);
--> statement-breakpoint
DROP INDEX "network_invoicing_authorities_text_uq";--> statement-breakpoint
ALTER TABLE "network_invoicing_authorities" ADD COLUMN "round" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "network_einvoicing_declarations" ADD CONSTRAINT "network_einvoicing_declarations_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_invoicing_authority_revocations" ADD CONSTRAINT "network_invoicing_authority_revocations_org_id_network_parties_org_id_fk" FOREIGN KEY ("org_id") REFERENCES "network_parties"("org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "network_einvoicing_declarations_org_idx" ON "network_einvoicing_declarations" USING btree ("org_id","declared_at");--> statement-breakpoint
CREATE UNIQUE INDEX "network_invoicing_authority_revocations_round_uq" ON "network_invoicing_authority_revocations" USING btree ("org_id","round");--> statement-breakpoint
CREATE UNIQUE INDEX "network_invoicing_authorities_round_uq" ON "network_invoicing_authorities" USING btree ("org_id","version","text_sha256","round");
--> statement-breakpoint
CREATE TRIGGER network_invoicing_authority_revocations_append_only BEFORE UPDATE OR DELETE ON network_invoicing_authority_revocations
  FOR EACH ROW EXECUTE FUNCTION network_invoicing_authority_append_only();
--> statement-breakpoint
CREATE TRIGGER network_einvoicing_declarations_append_only BEFORE UPDATE OR DELETE ON network_einvoicing_declarations
  FOR EACH ROW EXECUTE FUNCTION network_invoicing_authority_append_only();
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000FG06001', 'tax.einvoice.supplier_threshold_paise', 'default', '500000000000',
    '2020-10-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹500 crore (Notification 13/2020-Central Tax, from 1 October 2020), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG06002', 'tax.einvoice.supplier_threshold_paise', 'default', '100000000000',
    '2021-01-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹100 crore (Notification 88/2020-Central Tax, from 1 January 2021), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG06003', 'tax.einvoice.supplier_threshold_paise', 'default', '50000000000',
    '2021-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹50 crore (Notification 5/2021-Central Tax, from 1 April 2021), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG06004', 'tax.einvoice.supplier_threshold_paise', 'default', '20000000000',
    '2022-04-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹20 crore (Notification 1/2022-Central Tax, from 1 April 2022), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG06005', 'tax.einvoice.supplier_threshold_paise', 'default', '10000000000',
    '2022-10-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹10 crore (Notification 17/2022-Central Tax, from 1 October 2022), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now()),
  ('cfv_0000000000000000000FG06006', 'tax.einvoice.supplier_threshold_paise', 'default', '5000000000',
    '2023-08-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (FG-06), CA to confirm: e-invoicing applies to a registered person whose aggregate turnover in any financial year exceeded ₹5 crore (Notification 10/2023-Central Tax, from 1 August 2023), CGST Rules r.48(4).',
    'Read by Network against a supplier''s declared turnover band; only a band edge.', 'system', now(), 'system', now());
