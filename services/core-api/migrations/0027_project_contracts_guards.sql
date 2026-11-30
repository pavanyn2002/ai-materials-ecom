-- A generated contract never changes (docs/design/projects.md P5): a change is a new version
-- (R1-22 change requests), so what a customer and vendor agreed can always be shown as it was.
CREATE FUNCTION project_contract_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'contracts are versioned, not changed (% on %)', TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER project_contracts_frozen BEFORE UPDATE OR DELETE ON project_contracts
  FOR EACH ROW EXECUTE FUNCTION project_contract_frozen();
--> statement-breakpoint
ALTER TABLE project_contracts ADD CONSTRAINT project_contracts_ck CHECK (
  version > 0
  AND contract_value_paise >= 0
  AND (quote_id IS NULL) <> (package_quote_id IS NULL)
);
