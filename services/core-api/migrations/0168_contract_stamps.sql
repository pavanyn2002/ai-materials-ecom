-- Stamp duty on contracts (docs/design/stamp-duty.md ST1-ST5, §3; plan TC-03). Written by
-- hand, as drizzle-kit would write it; its snapshot follows 0167's.
--
-- project_contract_stamps: a contract version's e-stamp, bought through the e-sign provider before
-- its envelope is sent: the rule, state, duty and payer the version fixed when it was drawn up
-- (its document's `stamp`) and the provider's certificate. At most one per version; a trigger
-- refuses any change or deletion.
--
-- projects.stamp_duty.rules (statutory, dated, two people) is seeded with Karnataka's rule for
-- works contracts, OFF: its article (Karnataka Stamp Act 1957, Schedule, Art. 5(i-d)), its duty
-- and its payer are placeholders until a lawyer confirms them; while off no contract fixes a duty
-- and none is stamped, so every flow is as before. Switching it on is a later dated, two-person
-- row of the whole list (docs/compliance-checklist.md §14.9). projects.esign.excluded
-- (commercial, two people) takes its registry default, off, so no row is seeded for it.
CREATE TABLE "project_contract_stamps" (
	"contract_id" text PRIMARY KEY NOT NULL,
	"rule_code" text NOT NULL,
	"state_code" text NOT NULL,
	"duty_paise" bigint NOT NULL,
	"payer" text NOT NULL,
	"provider" text NOT NULL,
	"provider_instance" text,
	"certificate_ref" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_contract_stamps_ck" CHECK ("project_contract_stamps"."duty_paise" > 0 and "project_contract_stamps"."payer" in ('customer', 'vendor', 'shared') and "project_contract_stamps"."state_code" ~ '^[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "project_contract_stamps" ADD CONSTRAINT "project_contract_stamps_contract_id_project_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "project_contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION project_contract_stamp_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a contract''s e-stamp is never changed' USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_contract_stamps_frozen BEFORE UPDATE OR DELETE ON project_contract_stamps
  FOR EACH ROW EXECUTE FUNCTION project_contract_stamp_frozen();
--> statement-breakpoint
INSERT INTO config_values
  (id, key, scope, value, valid_from, status, approval, citation, note, created_by, created_at, activated_by, activated_at)
VALUES
  ('cfv_0000000000000000000TC03001', 'projects.stamp_duty.rules', 'default',
    '[{"code": "KA_WORKS_CONTRACT", "enabled": false, "state": "29", "document": "works_contract", "article": "the Karnataka Stamp Act, 1957, Schedule, Article 5(i-d) (placeholder: lawyer to confirm)", "computation": "fixed", "fixedPaise": 50000, "payer": "shared"}]',
    '2017-07-01T00:00:00+05:30', 'active', 'two',
    'Shipped default (TC-03), off, lawyer to confirm: stamp duty on a works contract signed for a site in Karnataka, under the Karnataka Stamp Act 1957, Schedule, Article 5(i-d) as a placeholder; the article, the duty (a placeholder of Rs 500) and who bears it (shared as a placeholder; s.30 puts it on the executants absent agreement) are to be confirmed before it is switched on.',
    NULL, 'system', now(), 'system', now());
